import { transports, format, createLogger as _createLogger } from "winston"
import { resolve, sep, dirname, basename, extname, join } from "path"
import { readdirSync, readFileSync } from "fs"
import Crypto             from "crypto"
import { BulkDataClient } from "../../index"
import {
    normalizeDestination,
} from "../lib/utils"



const { combine, timestamp, uncolorize, printf } = format;

/**
 * Finds the exportId of the run that started the export with the given status
 * endpoint, by looking for its kickoff entry in the log file and in the older
 * files the logger rotated out (log1.ndjson, log2.ndjson...). Returns null if
 * there is no such entry.
 */
export function findExportId(logPath: string, statusEndpoint: string): string | null
{
    const dir  = dirname(logPath)
    const ext  = extname(logPath)
    const name = basename(logPath, ext)
    const isLogFile = new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\d*" + ext.replace(".", "\\.") + "$")

    let files: string[]
    try {
        files = readdirSync(dir).filter(f => isLogFile.test(f))
    } catch {
        return null
    }

    // Only the newest kickoff counts, in case the same status endpoint was
    // ever reused. Rotated files hold older entries than the current one, and
    // the higher the number the older.
    const age = (f: string) => parseInt(f.slice(name.length, f.length - ext.length) || "0", 10)
    files.sort((a, b) => age(a) - age(b))

    for (const file of files) {
        let lines: string[]
        try {
            lines = readFileSync(join(dir, file), "utf8").split("\n")
        } catch {
            continue
        }
        for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i]
            if (!line.includes('"kickoff"') || !line.includes(statusEndpoint)) {
                continue
            }
            try {
                const entry = JSON.parse(line)
                const detail = entry.eventDetail || {}
                // statusEndpoint is logged since v1.4.0. Older kickoff entries
                // only have it as a response header, if those were logged.
                const headers = detail.responseHeaders || {}
                const location = detail.statusEndpoint || headers["content-location"] || headers["Content-Location"]
                if (entry.eventId === "kickoff" && entry.exportId && location === statusEndpoint) {
                    return entry.exportId
                }
            } catch {
                // Not a log entry we can read. Skip it.
            }
        }
    }

    return null
}

export function createLogger(
    destination: string,
    options: BulkDataClient.LoggingOptions = {},
    /**
     * The status endpoint of an export that is being resumed. Its entries
     * are then logged with the exportId of the run that started it, if that
     * is found in the log, so that the runs can be told apart from other
     * exports and stitched together.
     */
    resumeStatusEndpoint?: string
) {
    // Determine log file location
    let log_path = options.file;
    // Fall back to destination if the log file isn't explicitly set
    if (!log_path) {
      const normalDest = normalizeDestination(destination);
      if (normalDest && normalDest.startsWith(sep)) {
        // Destination is a local folder, we can just drop the log there
        log_path = resolve(normalDest, "log.ndjson");
      } else {
        // Destination is empty or a URL. Fall back to hardcoded path
        log_path = resolve(__dirname, "../../downloads/log.ndjson");
        console.log("Writing log to", log_path); // tell user where we put it
      }
    }

    let exportId = resumeStatusEndpoint ? findExportId(log_path, resumeStatusEndpoint) : null
    if (resumeStatusEndpoint) {
        console.log(exportId ?
            `Resuming export ${exportId} in the log` :
            "Could not find the kickoff of this export in the log. It will be logged as a separate export."
        )
    }
    exportId ||= Crypto.randomBytes(10).toString("hex");

    return _createLogger({
        silent: options.enabled === false,
        transports: [
            new transports.File({
                filename     : log_path,
                maxFiles     : 5,
                maxsize      : 1024 * 1024 * 50,
                tailable     : true,
                level        : "silly",
                eol          : "\n"
            })
        ],
        format: combine(
            timestamp({ format: "isoDateTime" }),
            uncolorize(),
            printf(info => JSON.stringify({
                ...options.metadata,
                exportId,
                timestamp  : info.timestamp,
                eventId    : info.eventId,
                eventDetail: info.eventDetail
            }))
        )
    })
}
