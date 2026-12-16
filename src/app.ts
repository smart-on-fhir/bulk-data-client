import                               "colors"
import { Command }              from "commander"
import { resolve }              from "path"
import { constants as osConstants } from "os"
import jose                     from "node-jose"
import prompt                   from "prompt-sync"
import { BulkDataClient }       from ".."
import { detectTokenUrl, exit } from "./lib/utils"
import Client                   from "./lib/BulkDataClient"
import CLIReporter              from "./reporters/cli"
import TextReporter             from "./reporters/text"
import { createLogger }         from "./loggers"
// @ts-ignore
import pkg                      from "../package.json"

const reporters = {
    cli : CLIReporter,
    text: TextReporter
}

const APP = new Command()

APP.name("node .")

APP.version(pkg.version)

// Bulk Data Server base URL
APP.option("-f, --fhir-url [url]"              , "FHIR server base URL. Must be set either as parameter or in the configuration file.")
APP.option('-F, --_outputFormat [string]'      , `The output format you expect.`)
APP.option("-s, --_since [date]"               , "Only include resources modified after this date")
APP.option('-t, --_type [list]'                , "Zero or more resource types to download. If omitted downloads everything.")
APP.option('-e, --_elements [list]'            , 'Zero or more FHIR elements to include in the downloaded resources')
APP.option('-p, --patient [list]'              , 'Zero or more patient IDs to be included. Implies --post')
APP.option('-i, --includeAssociatedData [list]', 'String of comma delimited values. When provided, server with support for the parameter and requested values SHALL return a pre-defined set of metadata associated with the request.')
APP.option('-q, --_typeFilter [string]'        , 'Experimental _typeFilter parameter passed as is to the server')
APP.option('--global'                          , 'Global (system-level) export')
APP.option('--post'                            , 'Use POST kick-off requests')
APP.option('-g, --group [id]'                  , 'Group ID - only include resources that belong to this group. Ignored if --global is set')
APP.option('--lenient'                         , 'Sets a "Prefer: handling=lenient" request header to tell the server to ignore unsupported parameters')
APP.option('-d, --destination [destination]'   , 'Download destination. See config/defaults.js for examples')
APP.option("--config <path>"                   , 'Relative path to config file.');
APP.option("--reporter [cli|text]"             , 'Reporter to use to render the output. "cli" renders fancy progress bars and tables. "text" is better for log files. Defaults to "cli".');
APP.option("-c, --custom [opt=val...]"         , "Custom parameters to be passed to the kick-off endpoint.");
APP.option("--status [url]"                    , "Status endpoint of already started export.");

APP.action(async (args: BulkDataClient.CLIOptions) => {
    const { config, ...params } = args;
    const defaultsPath = resolve(__dirname, "../config/defaults.js");  
    const base: BulkDataClient.NormalizedOptions = require(defaultsPath)
    const options: any = { ...base };
    
    if (config) {
        const configPath   = resolve(__dirname, "..", config);
        const cfg: BulkDataClient.ConfigFileOptions = require(configPath)
        Object.assign(options, cfg)
    }

    Object.assign(options, params)


    // Verify fhirUrl ----------------------------------------------------------
    if (!options.fhirUrl) {
        console.log(
            "A 'fhirUrl' is required as configuration option, or as '-f' or " +
            "'--fhir-url' parameter!".red
        )
        return APP.help()
    }
    options.fhirUrl = options.fhirUrl.replace(/\/*$/, "/")

    // Verify tokenUrl ---------------------------------------------------------
    if (!options.tokenUrl) {
        try {
            options.tokenUrl = await detectTokenUrl(options.fhirUrl);
        } catch {
            console.log(
                "Failed to auto-detect 'tokenUrl'! " +
                "Please set it in the config file".red
            )
            return;
        }
    }

    // Verify privateKey -------------------------------------------------------
    if (options.tokenUrl !== "none") {
        if (!options.privateKey) {
            console.log(
                "A 'privateKey' option must be set in the config file!".red
            )
            return;
        }

        try {
            options.privateKey = await jose.JWK.asKey(options.privateKey, "json")
        } catch {
            console.log(
                "Invalid 'privateKey' option in the config file!".red
            )
            return;
        }
    }

    options.log = {
        enabled: true,
        ...(options.log || {})
    }

    const client = new Client(options)
    const reporter = reporters[(options as BulkDataClient.NormalizedOptions).reporter](client)
    const logger = options.log.enabled ? createLogger(options.destination, options.log, options.status) : null
    if (logger) {

        const startTime = Date.now()

        let totalOutputFileCount  = 0
        let totalDeletedFileCount = 0
        let totalErrorFileCount   = 0
        let totalManifests        = 0

        // kickoff -------------------------------------------------------------
        client.on("kickOffEnd", ({ requestParameters, capabilityStatement, response, responseHeaders }) => {
            logger.log("info", {
                eventId: "kickoff",
                eventDetail: {
                    exportUrl          : response.requestUrl,
                    // Used to find this export's exportId when resuming it
                    statusEndpoint     : response.statusCode < 400 && response.headers?.["content-location"] || null,
                    errorCode          : response.statusCode >= 400 ? response.statusCode : null,
                    errorBody          : response.statusCode >= 400 ? response.body       : null,
                    softwareName       : capabilityStatement.software?.name              || null,
                    softwareVersion    : capabilityStatement.software?.version           || null,
                    softwareReleaseDate: capabilityStatement.software?.releaseDate       || null,
                    fhirVersion        : capabilityStatement.fhirVersion                 || null,
                    requestParameters, 
                    responseHeaders,
                    logVersion: "2"
                }
            })
        })

        // status_progress -----------------------------------------------------
        if (options.log.logStatusProgress) {
            client.on("exportProgress", e => {
                if (!e.virtual) { // skip the artificially triggered 100% event
                    logger.log("info", {
                        eventId: "status_progress",
                        eventDetail: {
                            body      : e.body,
                            xProgress : e.xProgressHeader,
                            retryAfter: e.retryAfterHeader
                        }
                    })
                }
            })
        }

        // status_error (retried) ----------------------------------------------
        // Logged as status_error (a status response other than 200 or 202, or
        // a failed request) with extra attempt, limit and delay properties,
        // rather than as a new event, which log readers may not understand
        client.on("exportRetry", ({ code, message, body, responseHeaders, attempt, limit, delay }) => {
            logger.log("warn", {
                eventId: "status_error",
                eventDetail: { body, code, message, responseHeaders, attempt, limit, delay }
            });
        })

        // status_error --------------------------------------------------------
        client.on("exportError", eventDetail => {
            logger.log("error", {
                eventId: "status_error",
                eventDetail
            });
        })

        // status_page_complete ------------------------------------------------
        client.on("exportPage", manifest => {
            totalOutputFileCount  += manifest.output.length
            totalDeletedFileCount += manifest.deleted?.length || 0
            totalErrorFileCount   += manifest.error?.length || 0
            totalManifests        += 1
            logger.log("info", {
                eventId: "status_page_complete",
                eventDetail: {
                    transactionTime : manifest.transactionTime,
                    outputFileCount : manifest.output.length,
                    deletedFileCount: manifest.deleted?.length || 0,
                    errorFileCount  : manifest.error?.length || 0
                }
            })
        })

        // manifest_complete ---------------------------------------------------
        client.on("manifestComplete", transactionTime => {
            logger.log("info", {
                eventId: "manifest_complete",
                eventDetail: {
                    transactionTime,
                    totalOutputFileCount,
                    totalDeletedFileCount,
                    totalErrorFileCount,
                    totalManifests
                }
            })
        })

        // status_complete -----------------------------------------------------
        client.on("exportComplete", manifest => {
            logger.log("info", {
                eventId: "status_complete",
                eventDetail: {
                    transactionTime: manifest.transactionTime
                }
            })
        })

        // download_request ----------------------------------------------------
        client.on("downloadStart", eventDetail => {
            logger.log("info", { eventId: "download_request", eventDetail })
        })

        // download_complete ---------------------------------------------------
        client.on("downloadComplete", eventDetail => {
            logger.log("info", { eventId: "download_complete", eventDetail })
        })

        // download_error ------------------------------------------------------
        client.on("downloadError", eventDetail => {
            logger.log("info", { eventId: "download_error", eventDetail })
        })

        // export_complete -----------------------------------------------------
        client.on("allDownloadsComplete", downloads => {
            const eventDetail = {
                files      : 0,
                resources  : 0,
                bytes      : 0,
                attachments: 0,
                duration   : Date.now() - startTime
            };
        
            downloads.forEach(d => {
                eventDetail.files       += 1
                eventDetail.resources   += d.resources
                eventDetail.bytes       += d.uncompressedBytes
                eventDetail.attachments += d.attachments
            })
        
            logger.log("info", { eventId: "export_complete", eventDetail })
        })
    }

    // Logs a client_error entry and only exits once everything logged so far
    // has been flushed to the log file. Calling process.exit() while winston
    // is still writing loses log entries.
    // If `exitCode` is given, exits with it without going through exit(),
    // which may prompt the user and would always exit with code 1.
    let failing = false
    const fail = (error: any, exitCode?: number) => {
        if (failing) {
            return
        }
        failing = true
        // In case anything else goes wrong before exit() is reached
        process.exitCode = exitCode ?? 1
        const done = () => exitCode === undefined ? exit(error) : process.exit(exitCode)
        if (!logger) {
            return done()
        }
        logger.once("finish", done)
        logger.error("info", {
            eventId: "client_error",
            eventDetail: {
                error: error?.stack ?? String(error)
            }
        })
        logger.end()
    }

    process.on("uncaughtException", error => fail(error));

    // Without these handlers SIGHUP and SIGTERM end the process at once and
    // nothing is printed or logged. That happens to long exports started in
    // the background when the SSH session drops (Node undoes `nohup`) or
    // when the OS ends the login session's processes on logout. Log the
    // signal and exit with the usual 128 + signal number code instead.
    // SIGINT (Ctrl+C) is logged the same way, so that a canceled export does
    // not look like it is still running, or like it succeeded (exit code 0).
    const signalReasons: Partial<Record<NodeJS.Signals, string>> = {
        SIGINT : "the export was canceled by the user (Ctrl+C)",
        SIGHUP : "the terminal or SSH session the client was started from was closed",
        SIGTERM: "something asked the client to stop, e.g. kill, systemd or the OS ending the login session on logout",
    }
    let stopping = false
    for (const signal of Object.keys(signalReasons) as NodeJS.Signals[]) {
        process.on(signal, () => {
            const exitCode = 128 + osConstants.signals[signal]
            // A second signal (e.g. pressing Ctrl+C again) exits without
            // waiting for the log to be flushed
            if (stopping) {
                process.exit(exitCode)
            }
            stopping = true
            const message = `Received ${signal}: ${signalReasons[signal]}. ` + (client.statusEndpoint ?
                `The export may still be running on the server. To resume it, ` +
                `run the client again with --status ${client.statusEndpoint}` :
                `The export had not been started on the server yet.`)
            reporter.detach()
            client.abort()
            if (signal === "SIGINT") {
                console.log("\nExport canceled.".magenta.bold)
            }
            console.error(message)
            // A plain message: a stack trace says nothing useful here
            fail(message, exitCode)
        })
    }

    client.on("error", error => {
        console.error(error)
        fail(error)
    })

    await client.run(options.status)
    .then(async () => {
        if (options.reporter === "cli") {
            const answer = prompt()("Do you want to signal the server that this export can be removed? [Y/n]".cyan);
            if (!answer || answer.toLowerCase() === 'y') {
                // The files are already downloaded, so a failure here is only
                // worth a warning, not a failed run
                await client.cancelExport(client.statusEndpoint!).then(
                    () => console.log("\nThe server was asked to remove this export!".green.bold),
                    error => console.log(`\nCould not ask the server to remove this export: ${error.message}`.yellow)
                )
            }
        }
    })
    .catch(fail)
})

async function main() {
    await APP.parseAsync(process.argv);
}

main()
