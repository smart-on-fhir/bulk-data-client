import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs"
import { expect }                          from "@hapi/code"
import { emptyFolder, mockServer, invoke } from "./lib"
import { findExportId }                    from "../src/loggers"



describe('Logging', function () {

    this.timeout(10000);

    after(async () => {
        emptyFolder(__dirname + "/tmp/downloads/attachments")
        emptyFolder(__dirname + "/tmp/downloads/error")
        emptyFolder(__dirname + "/tmp/downloads/deleted")
        emptyFolder(__dirname + "/tmp/downloads")
    });
    
    afterEach(async () => {
        if (existsSync(__dirname + "/tmp/log.ndjson")) {
            rmSync(__dirname + "/tmp/log.ndjson")
        }
        if (existsSync(__dirname + "/tmp/config.js")) {
            rmSync(__dirname + "/tmp/config.js")
        }
    })
    
    describe('kickoff', () => {

        // Emits the kickOffEnd event if we got error response
        it ("emits kickoff in case of server error", async () => {

            mockServer.mock("/metadata", {
                status: 200,
                body: {
                    fhirVersion: 100,
                    software: {
                        name: "Software Name",
                        version: "Software Version",
                        releaseDate: "01-02-03"
                    }
                }
            });

            mockServer.mock("/Patient/$export", { status: 404, body: "", headers: { "content-location": "x"}});

            const { log } = await invoke({options: {logResponseHeaders: []}})
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "kickoff")
            
            expect(entry, "kickoff log entry not found").to.exist()
            expect(entry.eventDetail).to.equal({
                "exportUrl": mockServer.baseUrl + "/Patient/$export",
                "statusEndpoint": null,
                "errorCode": 404,
                "errorBody": "Not Found",
                "softwareName": "Software Name",
                "softwareVersion": "Software Version",
                "softwareReleaseDate": "01-02-03",
                "fhirVersion": 100,
                "requestParameters": {},
                "responseHeaders": {},
                logVersion: '2'
            })
        })

        it ("emits kickoff in case of invalid response", async () => {

            mockServer.mock("/metadata", {
                status: 200,
                body: {
                    fhirVersion: 100,
                    software: {
                        name: "Software Name",
                        version: "Software Version",
                        releaseDate: "01-02-03"
                    }
                }
            });

            mockServer.mock("/Patient/$export", { status: 200, body: "" });

            const { log } = await invoke({options: {logResponseHeaders: []}})
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "kickoff")
            
            expect(entry, "kickoff log entry not found").to.exist()
            expect(entry.eventDetail).to.equal({
                "exportUrl": mockServer.baseUrl + "/Patient/$export",
                "statusEndpoint": null,
                "errorCode": 404,
                "errorBody": "Not Found",
                "softwareName": "Software Name",
                "softwareVersion": "Software Version",
                "softwareReleaseDate": "01-02-03",
                "fhirVersion": 100,
                "requestParameters": {},
                "responseHeaders": {},
                logVersion: '2'
            })
        })

        it ("emits kickoff in case of missing CapabilityStatement", async () => {

            mockServer.mock("/metadata", { status: 404 });

            mockServer.mock("/Patient/$export", { status: 200, body: "" });

            const { log } = await invoke({options: {logResponseHeaders: []}})
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "kickoff")
            
            expect(entry, "kickoff log entry not found").to.exist()
            expect(entry.eventDetail).to.equal({
                "exportUrl": mockServer.baseUrl + "/Patient/$export",
                "statusEndpoint": null,
                "errorCode": 404,
                "errorBody": "Not Found",
                "softwareName": null,
                "softwareVersion": null,
                "softwareReleaseDate": null,
                "fhirVersion": null,
                "requestParameters": {},
                "responseHeaders": {},
                logVersion: '2'
            })
        })

        it ("includes request parameters in kickoff log entries", async () => {

            mockServer.mock("/metadata", {
                status: 200,
                body: {
                    fhirVersion: 100,
                    software: {
                        name: "Software Name",
                        version: "Software Version",
                        releaseDate: "01-02-03"
                    }
                }
            });

            mockServer.mock("/Patient/$export", { status: 200 });

            const { log } = await invoke({ args: ["--_since", "2020" ], options: {logResponseHeaders: []}})
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "kickoff")
            expect(entry, "kickoff log entry not found").to.exist()
            expect(entry.eventDetail).to.be.an.object()
            expect(entry.eventDetail.exportUrl).to.be.a.string()
            expect(entry.eventDetail.exportUrl).to.startWith(mockServer.baseUrl + "/Patient/$export")
            expect(entry.eventDetail.exportUrl).to.match(/\?_since=.*$/)
            expect(entry.eventDetail.requestParameters).to.be.an.object()
            expect(entry.eventDetail.requestParameters._since).to.exist()
        })

        it ("includes responseHeaders in kickoff log entries", async () => {
            mockServer.mock("/metadata", {
                status: 200,
                body: {
                    fhirVersion: 100,
                    software: {
                        name: "Software Name",
                        version: "Software Version",
                        releaseDate: "01-02-03"
                    }
                }
            });
            // NOTE: Request endpoint is invalid without the "\\"
            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status",
                    "x-debugging-header": "someValue",
                },
                body: ""
            });

            const { log } = await invoke({ options: { logResponseHeaders: 'all'} })
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "kickoff")
            expect(entry, "kickoff log entry not found").to.exist()
            expect(entry.eventDetail).to.be.an.object()
            expect(entry.eventDetail.responseHeaders).to.be.an.object()
            expect(entry.eventDetail.responseHeaders).to.include({"x-debugging-header": "someValue"})
        })

        it ("can filter responseHeaders of kickoff events with client's logResponseHeaders option", async () => {
            mockServer.mock("/metadata", {
                status: 200,
                body: {
                    fhirVersion: 100,
                    software: {
                        name: "Software Name",
                        version: "Software Version",
                        releaseDate: "01-02-03"
                    }
                }
            });
            // NOTE: Request endpoint is invalid without the "\\"
            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status",
                    "x-debugging-header": "someValue",
                },
                body: ""
            });

            const { log } = await invoke({ options: { logResponseHeaders: ['x-debugging-header', 'content-location']} })
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "kickoff")
            expect(entry, "kickoff log entry not found").to.exist()
            expect(entry.eventDetail).to.be.an.object()
            expect(entry.eventDetail.responseHeaders).to.be.an.object()
            expect(entry.eventDetail.responseHeaders).to.equal({
                "content-location": mockServer.baseUrl + "/status",
                "x-debugging-header": "someValue",
            })
        })
    })


    describe('status events', () => {

        it ("logs status_progress events in case of 202 status responses", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                },
                body: ""
            });

            let counter = 0

            mockServer.mock("/status", {
                handler(req, res) {
                    if (++counter < 4) {
                        res.setHeader("x-progress", counter * 30 + "%")
                        res.setHeader("retry-after", "1")
                        res.status(202)
                        res.send("")
                    } else {
                        res.json({}) // manifest
                    }
                }
            })

            const { log } = await invoke({ options: { log: { logStatusProgress: true } } })
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(l => l.eventId === "status_progress");

            expect(logs.length, "must have 3 status_progress log entries").to.equal(3)
            expect(logs[0].eventDetail.xProgress).to.equal("30%")
            expect(logs[1].eventDetail.xProgress).to.equal("60%")
            expect(logs[2].eventDetail.xProgress).to.equal("90%")
        })

        it ("logs status_error events", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                },
                body: ""
            });

            mockServer.mock("/status", { 
                status: 404, 
                body: "Status endpoint not found", 
                headers: {"x-debugging-header": "someValue"} 
            })

            const { log } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "status_error")
            expect(entry).to.exist()
            expect(entry.eventDetail.code).to.equal(404)
            expect(entry.eventDetail.body).to.equal("Status endpoint not found")
            // 404 is not retried
            expect(entry.eventDetail).to.include({ attempt: 0, limit: 300, delay: null })
            // Check response headers of status_error events
            expect(entry.eventDetail.responseHeaders).to.include({"x-debugging-header": "someValue"})
        })

        it ("logs the retries made in the last status_error when giving up", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });
            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: { "content-location": mockServer.baseUrl + "/status" },
                body: ""
            });
            mockServer.mock("/status", { status: 503, body: "" })

            const { log, exitCode } = await invoke({
                options: { statusRetry: { limit: 2, maxDelay: 10 } }
            })
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const errors = logs.filter(l => l.eventId === "status_error").map(l => l.eventDetail)
            expect(exitCode).to.equal(1)
            expect(errors.map(e => [e.attempt, e.limit, e.delay])).to.equal([[1, 2, 10], [2, 2, 10], [2, 2, null]])
            expect(errors.map(e => e.code)).to.only.include(503)
        })

        it ("can filter responseHeaders of status_error events with client's logResponseHeaders option", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                },
                body: ""
            });

            mockServer.mock("/status", { 
                status: 404, 
                body: "Status endpoint not found", 
                headers: {"x-debugging-header": "someValue"}
            })

            const { log } = await invoke({options: { logResponseHeaders: ['x-debugging-header']}})
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "status_error")
            expect(entry).to.exist()
            expect(entry.eventDetail.code).to.equal(404)
            expect(entry.eventDetail.body).to.equal("Status endpoint not found")
            // Check response headers of status_error events
            expect(entry.eventDetail.responseHeaders).to.equal({"x-debugging-header": "someValue"})
        })

        it ("logs status_complete events", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                },
                body: ""
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{}, {}, {}],
                deleted: [{}, {}],
                error: [{}]
            }})

            const { log } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "status_complete")
            expect(entry).to.exist()
            expect(entry.eventDetail.transactionTime).to.exist()
            // expect(entry.eventDetail.outputFileCount).to.equal(3)
            // expect(entry.eventDetail.deletedFileCount).to.equal(2)
            // expect(entry.eventDetail.errorFileCount).to.equal(1)
        })

        it ("handles manifests without an error array", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                },
                body: ""
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: []
            }})

            const { log, exitCode } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "status_page_complete")
            expect(exitCode).to.equal(0)
            expect(entry, "status_page_complete log entry not found").to.exist()
            expect(entry.eventDetail.errorFileCount).to.equal(0)
            expect(logs.find(l => l.eventId === "client_error")).to.not.exist()
        })

        // A manifest entry without "url" makes the client fail. The CLI used
        // to exit without waiting for the log to be flushed, losing the
        // client_error entry and sometimes earlier ones like status_complete
        it ("logs client_error after all earlier entries when the client fails", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                },
                body: ""
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{}]
            }})

            const { log, exitCode } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const ids = logs.map(l => l.eventId)
            expect(exitCode).to.equal(1)
            expect(ids).to.include(["kickoff", "status_complete", "status_error", "client_error"])
            expect(ids[ids.length - 1]).to.equal("client_error")
            expect(logs.find(l => l.eventId === "status_error").eventDetail.message).to.startWith("The export manifest output[0] has no url")
        })

        it ("logs client_error when the export fails", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });
            mockServer.mock("/Patient/\\$export", { status: 404, body: "" });

            const { log, exitCode } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "client_error")
            expect(exitCode).to.equal(1)
            expect(entry, "client_error log entry not found").to.exist()
            expect(entry.eventDetail.error).to.include("404")
        })

        // Without SHOW_ERRORS the CLI asks whether to show error details,
        // which used to fail without a terminal and end the run with code 0
        it ("exits with code 1 on errors when there is no terminal to prompt in", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });
            mockServer.mock("/Patient/\\$export", { status: 404, body: "" });

            const { exitCode } = await invoke({ env: { SHOW_ERRORS: undefined } })
            expect(exitCode).to.equal(1)
        })

        // SIGHUP and SIGTERM used to end the process silently, with nothing
        // in the console or the log, e.g. when the SSH session of a long
        // export started in the background dropped. SIGINT (Ctrl+C) logged
        // nothing either and exited with code 0
        for (const [signal, code] of [["SIGINT", 130], ["SIGHUP", 129], ["SIGTERM", 143]] as const) {
            it (`logs client_error and exits with code ${code} on ${signal}`, async () => {

                mockServer.mock("/metadata", { status: 200, body: {} });
                mockServer.mock("/Patient/\\$export", {
                    status: 200,
                    headers: { "content-location": mockServer.baseUrl + "/status" },
                    body: ""
                });
                mockServer.mock("/status", {
                    status: 202,
                    headers: { "x-progress": "Searched 10 of 100 patients", "retry-after": "1" },
                    body: ""
                });

                const { log, exitCode } = await invoke({
                    onSpawn: client => {
                        // Send the signal once the export is being polled
                        const timer = setInterval(() => {
                            if (readFileSync(__dirname + "/tmp/log.ndjson", "utf8").includes('"kickoff"')) {
                                clearInterval(timer)
                                client.kill(signal)
                            }
                        }, 100)
                        client.on("close", () => clearInterval(timer))
                    }
                })
                const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
                const entry = logs.find(l => l.eventId === "client_error")
                expect(exitCode).to.equal(code)
                expect(entry, "client_error log entry not found").to.exist()
                expect(entry.eventDetail.error).to.startWith(`Received ${signal}: `)
                expect(entry.eventDetail.error).to.not.include("\n")
                expect(entry.eventDetail.error).to.include(`--status ${mockServer.baseUrl}/status`)
                expect(logs[logs.length - 1].eventId).to.equal("client_error")
            })
        }

        it ("logs status_error with retry details when a status request is retried", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });
            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: { "content-location": mockServer.baseUrl + "/status" },
                body: ""
            });
            let statusRequests = 0
            mockServer.mock("/status", {
                handler: (req, res) => {
                    if (++statusRequests === 1) {
                        res.status(503).json({ resourceType: "OperationOutcome", issue: [] })
                    } else {
                        res.json({ transactionTime: new Date().toISOString(), output: [] })
                    }
                }
            });

            const { log, exitCode } = await invoke({
                options: { statusRetry: { limit: 3, maxDelay: 10 } }
            })
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const errors = logs.filter(l => l.eventId === "status_error")
            const entry = errors[0]
            expect(exitCode).to.equal(0)
            expect(errors.length).to.equal(1)
            expect(entry, "status_error log entry not found").to.exist()
            expect(entry.eventDetail).to.include({
                attempt: 1,
                limit  : 3,
                delay  : 10,
                code   : 503,
                message: "Unexpected status response 503 Service Unavailable",
                body   : { resourceType: "OperationOutcome", issue: [] }
            })
            expect(logs.map(l => l.eventId)).to.include(["status_complete", "export_complete"])
        })

        it ("logs status_error on invalid manifest", async () => {

            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                },
                body: ""
            });

            mockServer.mock("/status", { status: 200, body: {}})

            const { log } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "status_error")
            expect(entry).to.exist()
            expect(entry.eventDetail.code).to.equal(200)
            expect(entry.eventDetail.body).to.equal({})
            expect(entry.eventDetail.message).to.equal(
                "The export manifest output is not an array: Expected undefined " +
                "to be an array but got 'undefined'"
            )
        })

    })

    describe('download events', () => {

        it ("download without errors", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                }
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [
                    {
                        url : mockServer.baseUrl + "/downloads/file1",
                        type: "Patient"
                    },
                    {
                        url : mockServer.baseUrl + "/downloads/docRef",
                        type: "DocumentReference"
                    }
                ],
                deleted: [{
                    url : mockServer.baseUrl + "/downloads/deleted",
                    type: "Bundle"
                }],
                error: [{
                    url : mockServer.baseUrl + "/downloads/errors",
                    type: "OperationOutcome"
                }]
            }})

            mockServer.mock("/downloads/file1", { 
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.end('{"resourceType":"Patient"}\n{"resourceType":"Patient"}')
                }
            })

            mockServer.mock("/downloads/errors", { 
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.end('{"resourceType":"OperationOutcome"}')
                }
            })

            mockServer.mock("/downloads/deleted", { 
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.end('{"resourceType":"Bundle"}')
                }
            })

            mockServer.mock("/downloads/docRef", {
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.json({
                        "resourceType": "DocumentReference",
                        "content": [
                            {
                                "attachment": {
                                    "contentType": "application/pdf",
                                    "url": mockServer.baseUrl + "/document.pdf",
                                    "size": 1084656
                                }
                            }
                        ]
                    })
                }
            })

            mockServer.mock("/document.pdf", { body: "PDF" })

            const { log } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line))
            
            expect(logs[0]).to.exist()
            expect(logs[0].eventId).to.equal("kickoff")

            // /downloads/file1 ------------------------------------------------
            {
                const entries = logs.filter(e => e.eventId === "download_request" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/file1")
                expect(
                    entries.length,
                    'download_request should be logged once for "/downloads/file1"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/downloads/file1")
                expect(entries[0].eventDetail.itemType).to.equal("output")
                expect(entries[0].eventDetail.resourceType).to.equal("Patient")
            }

            {
                const entries = logs.filter(e => e.eventId === "download_complete" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/file1")
                expect(
                    entries.length,
                    'download_complete should be logged once for "/downloads/file1"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/downloads/file1")
            }

            // /downloads/docRef -----------------------------------------------
            {
                const entries = logs.filter(e => e.eventId === "download_request" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/docRef")
                expect(
                    entries.length,
                    'download_request should be logged once for "/downloads/docRef"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/downloads/docRef")
                expect(entries[0].eventDetail.itemType).to.equal("output")
                expect(entries[0].eventDetail.resourceType).to.equal("DocumentReference")
            }

            {
                const entries = logs.filter(e => e.eventId === "download_complete" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/docRef")
                expect(
                    entries.length,
                    'download_complete should be logged once for "/downloads/docRef"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/downloads/docRef")
            }

            // /downloads/deleted ----------------------------------------------
            {
                const entries = logs.filter(e => e.eventId === "download_request" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/deleted")
                expect(
                    entries.length,
                    'download_request should be logged once for "/downloads/deleted"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/downloads/deleted")
                expect(entries[0].eventDetail.itemType).to.equal("deleted")
                expect(entries[0].eventDetail.resourceType).to.equal("Bundle")
            }

            {
                const entries = logs.filter(e => e.eventId === "download_complete" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/deleted")
                expect(
                    entries.length,
                    'download_complete should be logged once for "/downloads/deleted"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/downloads/deleted")
            }

            // /downloads/errors -----------------------------------------------
            {
                const entries = logs.filter(e => e.eventId === "download_request" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/errors")
                expect(
                    entries.length,
                    'download_request should be logged once for "/downloads/errors"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/downloads/errors")
                expect(entries[0].eventDetail.itemType).to.equal("error")
                expect(entries[0].eventDetail.resourceType).to.equal("OperationOutcome")
            }

            {
                const entries = logs.filter(e => e.eventId === "download_complete" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/errors")
                expect(
                    entries.length,
                    'download_complete should be logged once for "/downloads/errors"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/downloads/errors")
            }

            // /document.pdf ---------------------------------------------------
            {
                const entries = logs.filter(e => e.eventId === "download_request" && e.eventDetail.fileUrl === mockServer.baseUrl + "/document.pdf")
                expect(
                    entries.length,
                    'download_request should be logged once for "/document.pdf"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/document.pdf")
                expect(entries[0].eventDetail.itemType).to.equal("attachment")
                expect(entries[0].eventDetail.resourceType).to.equal(null)
            }

            {
                const entries = logs.filter(e => e.eventId === "download_complete" && e.eventDetail.fileUrl === mockServer.baseUrl + "/document.pdf")
                expect(
                    entries.length,
                    'download_complete should be logged once for "/document.pdf"'
                ).to.equal(1)
                expect(entries[0].eventDetail.fileUrl, "invalid fileUrl").to.equal(mockServer.baseUrl + "/document.pdf")
            }


            // export_complete -------------------------------------------------
            {
                const entries = logs.filter(e => e.eventId === "export_complete")
                expect(
                    entries.length,
                    'export_complete should be logged once'
                ).to.equal(1)
                expect(entries[0].eventDetail.files, "must report 4 files").to.equal(4)
                expect(entries[0].eventDetail.resources, "must report 5 resources").to.equal(5)
                expect(entries[0].eventDetail.attachments, "must report 1 attachment").to.equal(1)
                expect(entries[0].eventDetail.bytes, "must report some bytes").to.be.greaterThan(0)
                expect(entries[0].eventDetail.duration, "must report some duration").to.be.greaterThan(0)
            }
            
        })

        it ("logs download_error events on server errors", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                }
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{
                    url : mockServer.baseUrl + "/downloads/file1.json",
                    type: "Patient"
                }],
                error: [],
            }})

            // Simulate 404 for downloads/file1.json with some response headers
            mockServer.mock("/downloads/file1.json", { 
                status: 404, 
                body: '',
                headers: {"x-debugging-header": "someValue"}
            })

            const { log } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            // console.log(logs)
            const entry = logs.find(l => l.eventId === "download_error")
            expect(entry).to.exist()
            expect(entry.eventDetail.fileUrl).to.equal(mockServer.baseUrl + "/downloads/file1.json")
            expect(entry.eventDetail.body).to.equal(null)
            expect(entry.eventDetail.message).to.equal(
                `Downloading the file from ${mockServer.baseUrl}/downloads/file1.json returned HTTP status code 404.`
            )
            expect(entry.eventDetail.responseHeaders).to.be.object()
            expect(entry.eventDetail.responseHeaders).to.include({"x-debugging-header": "someValue"})
        })
        
        it ("retries downloading even if initial download fails", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                }
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{
                    url : mockServer.baseUrl + "/downloads/file1.json",
                    type: "Patient"
                }],
                error: [],
            }})

            let numTries = 0
            mockServer.mock("/downloads/file1.json", {
                handler(req, res) {
                    numTries += 1 
                    // Simulate 502 for downloads/file1.json with some response headers
                    if (numTries <= 1) { 
                        res.status(502)
                        res.set("x-debugging-header", "someValue")
                        res.end('')
                    } else { 
                        // Succeed on the second request
                        res.status(200)
                        res.set("x-debugging-header", "someValue")
                        res.set("content-type", "application/fhir+ndjson")
                        res.set("Content-Disposition", "attachment")
                        res.end('{"resourceType":"Patient"}\n{"resourceType":"Patient"}')
                    }
                }
            })

            const { log } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entries = logs.filter(e => e.eventId === "download_request" && e.eventDetail.fileUrl === mockServer.baseUrl + "/downloads/file1.json")
            expect(
                entries.length,
                'download_request should be logged twice for "/downloads/file1.json"'
            ).to.equal(1)
            expect(entries[0].eventDetail.fileUrl).to.equal(mockServer.baseUrl + "/downloads/file1.json")
            expect(entries[0].eventDetail.itemType).to.equal("output")
            expect(entries[0].eventDetail.resourceType).to.equal("Patient")
            // Evidence of Failure 
            expect(numTries).to.equal(2)
        })

        it ("logs download_error events on invalid file contents", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                }
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{
                    url : mockServer.baseUrl + "/downloads/file1",
                    type: "Patient"
                }],
                error: []
            }})

            mockServer.mock("/downloads/file1", { 
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.end('{"resourceType":"Patient"}\n{"resourceType":"BadType"}')
                }
            })

            const { log } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "download_error")
            expect(entry).to.exist()
            expect(entry.eventDetail.fileUrl).to.equal(mockServer.baseUrl + "/downloads/file1")
            expect(entry.eventDetail.body).to.equal(null)
            expect(entry.eventDetail.message).to.equal(
                'Error parsing NDJSON on line 2: Error: Expected each resource ' + 
                'to have a "Patient" resourceType but found "BadType"'
            )
        })

        it ("logs download_error events on invalid resource count", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                }
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{
                    url : mockServer.baseUrl + "/downloads/file1",
                    type: "Patient",
                    count: 30
                }],
                error: []
            }})

            mockServer.mock("/downloads/file1", { 
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.end('{"resourceType":"Patient"}\n{"resourceType":"Patient"}')
                }
            })

            const { log } = await invoke()
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "download_error")
            expect(entry).to.exist()
            expect(entry.eventDetail.fileUrl).to.equal(mockServer.baseUrl + "/downloads/file1")
            expect(entry.eventDetail.body).to.equal(null)
            expect(entry.eventDetail.message).to.equal('Expected 30 resources but found 2')
        })

        it ("logs download_error events on attachments", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                }
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{
                    url : mockServer.baseUrl + "/downloads/file1",
                    type: "DocumentReference",
                    count: 1
                }],
                error: []
            }})

            mockServer.mock("/downloads/file1", {
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.json({
                        "resourceType": "DocumentReference",
                        "content": [
                            {
                                "attachment": {
                                    "contentType": "application/pdf",
                                    "url": mockServer.baseUrl + "/document.pdf",
                                    "size": 1084656
                                }
                            }
                        ]
                    })
                }
            })

            mockServer.mock("/document.pdf", { status: 500, headers: {'x-debugging-header': "someValue"} })

            // Default limit of 5 attempts will run up against 10sec maximum execution time for test
            const { log } = await invoke({options: {fileDownloadRetry: {limit: 2}}})
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            const entry = logs.find(l => l.eventId === "download_error")
            expect(entry).to.exist()
            expect(entry.eventDetail.fileUrl).to.equal(mockServer.baseUrl + "/document.pdf")
            expect(entry.eventDetail.body).to.equal(null)
            expect(entry.eventDetail.message).to.equal(
                `Downloading the file from ${mockServer.baseUrl}/document.pdf returned HTTP status code 500.`
            )
            expect(entry.eventDetail.responseHeaders).to.include({"x-debugging-header": "someValue"})
        })

        it ("logs download_error events if attachment errors are ignored", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                }
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{
                    url : mockServer.baseUrl + "/downloads/file1",
                    type: "DocumentReference",
                    count: 1
                }],
                error: []
            }})

            mockServer.mock("/downloads/file1", {
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.json({
                        "resourceType": "DocumentReference",
                        "content": [
                            {
                                "attachment": {
                                    "contentType": "application/pdf",
                                    "url": mockServer.baseUrl + "/document.pdf",
                                    "size": 1084656
                                }
                            }
                        ]
                    })
                }
            })

            mockServer.mock("/document.pdf", { status: 500, headers: {'x-debugging-header': "someValue"} })

            // Default limit of 5 attempts will run up against 10sec maximum execution time for test
            const { log } = await invoke({ options: { fileDownloadRetry: {limit: 2}, ignoreAttachmentDownloadErrors: true }})
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            // console.log(logs)
            const entry = logs.find(l => l.eventId === "download_error")
            expect(entry).to.exist()
            expect(entry.eventDetail.fileUrl).to.equal(mockServer.baseUrl + "/document.pdf")
            expect(entry.eventDetail.body).to.equal(null)
            expect(entry.eventDetail.message).to.equal(
                `Downloading the file from ${mockServer.baseUrl}/document.pdf returned HTTP status code 500.`
            )
            expect(entry.eventDetail.responseHeaders).to.include({"x-debugging-header": "someValue"})
            
            expect(logs.find(l => l.eventId === "export_complete")).to.exist()
        })

        it ("downloadAttachments can be a mime type whitelist", async () => {
            
            mockServer.mock("/metadata", { status: 200, body: {} });

            mockServer.mock("/Patient/\\$export", {
                status: 200,
                headers: {
                    "content-location": mockServer.baseUrl + "/status"
                }
            });

            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: [{
                    url : mockServer.baseUrl + "/downloads/file1",
                    type: "DocumentReference",
                    count: 1
                }],
                error: []
            }})

            mockServer.mock("/downloads/file1", {
                handler(req, res) {
                    res.set("content-type", "application/fhir+ndjson")
                    res.set("Content-Disposition", "attachment")
                    res.json({
                        "resourceType": "DocumentReference",
                        "content": [
                            {
                                "attachment": {
                                    "contentType": "application/pdf",
                                    "url": mockServer.baseUrl + "/document.pdf",
                                    "size": 1084656
                                }
                            },
                            {
                                "attachment": {
                                    "contentType": "text/plain",
                                    "url": mockServer.baseUrl + "/test.txt",
                                    "size": 100
                                }
                            }
                        ]
                    })
                }
            })

            mockServer.mock("/document.pdf", {
                body: "Some PDF",
                headers: {
                    "content-type": "text/plain"
                }
            })

            mockServer.mock("/test.txt", {
                handler(req, res) {
                    res.status(500).end("This file should not be downloaded")
                }
            })

            // Default limit of 5 attempts will run up against 10sec maximum execution time for test
            const { log } = await invoke({
                options: {
                    fileDownloadRetry: {
                        limit: 2
                    },
                    downloadAttachments: ["application/pdf"]
                },
                // stdio: "inherit"
            })
            const logs = log.split("\n").filter(Boolean).map(line => JSON.parse(line));
            // console.log(logs)

            const pdfLog = logs.find(l => l.eventId === "download_complete" && l.eventDetail.fileUrl === `${mockServer.baseUrl}/document.pdf`)
            const txtLog = logs.find(l => l.eventId === "download_complete" && l.eventDetail.fileUrl === `${mockServer.baseUrl}/test.pdf`)

            expect(pdfLog, "PDF should be downloaded").to.exist()
            expect(txtLog, "PDF should NOT be downloaded").to.not.exist()
        })
    })

    // A run resumed with --status used to log under a new exportId and
    // without a kickoff, so log readers could not tell which export it was
    describe('resumed exports', () => {

        const logFile = __dirname + "/tmp/log.ndjson"

        function mockCompleteExport() {
            mockServer.mock("/metadata", { status: 200, body: {} });
            mockServer.mock("/Patient/\\$export", {
                status: 202,
                headers: { "content-location": mockServer.baseUrl + "/status" },
                body: ""
            });
            mockServer.mock("/status", { status: 200, body: {
                transactionTime: new Date().toISOString(),
                output: []
            }})
        }

        const readLog = () => readFileSync(logFile, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line))

        it ("logs the status endpoint in kickoff", async () => {
            mockCompleteExport()
            await invoke()
            const kickoff = readLog().find(l => l.eventId === "kickoff")
            expect(kickoff.eventDetail.statusEndpoint).to.equal(mockServer.baseUrl + "/status")
        })

        it ("logs a resumed export with the exportId of its kickoff, and no new kickoff", async () => {
            mockCompleteExport()
            const { exitCode } = await invoke()
            expect(exitCode).to.equal(0)
            const exportId = readLog()[0].exportId
            const firstRun = readLog().length

            // Another export in between must not be confused with this one
            writeFileSync(logFile, JSON.stringify({ exportId: "other", eventId: "kickoff", eventDetail: {
                statusEndpoint: mockServer.baseUrl + "/other-status"
            }}) + "\n", { flag: "a" })

            const resumed = await invoke({ args: ["--status", mockServer.baseUrl + "/status"] })
            expect(resumed.exitCode).to.equal(0)
            const secondRun = readLog().slice(firstRun + 1)
            expect(secondRun.length).to.be.greaterThan(0)
            expect(secondRun.map(l => l.exportId)).to.only.include(exportId)
            expect(secondRun.map(l => l.eventId)).to.not.include("kickoff")
            expect(secondRun.map(l => l.eventId)).to.include(["status_complete", "export_complete"])
        })

        it ("finds kickoff entries from before statusEndpoint was logged by their content-location header", async () => {
            mockCompleteExport()
            writeFileSync(logFile, JSON.stringify({ exportId: "old-export", eventId: "kickoff", eventDetail: {
                responseHeaders: { "content-location": mockServer.baseUrl + "/status" }
            }}) + "\n")
            await invoke({ args: ["--status", mockServer.baseUrl + "/status"] })
            expect(readLog().slice(1).map(l => l.exportId)).to.only.include("old-export")
        })

        it ("logs a resumed export under a new exportId if its kickoff is not in the log", async () => {
            mockCompleteExport()
            await invoke({ args: ["--status", mockServer.baseUrl + "/status"] })
            const ids = new Set(readLog().map(l => l.exportId))
            expect(ids.size).to.equal(1)
            expect([...ids][0]).to.match(/^[0-9a-f]{20}$/)
        })

        it ("looks for the kickoff in rotated log files too", () => {
            const dir = __dirname + "/tmp/rotated-logs"
            rmSync(dir, { recursive: true, force: true })
            mkdirSync(dir)
            const kickoff = (exportId: string, statusEndpoint: string) => JSON.stringify({
                exportId, eventId: "kickoff", eventDetail: { statusEndpoint }
            }) + "\n"
            try {
                writeFileSync(dir + "/log.ndjson" , kickoff("newest", "https://x/status/2"))
                writeFileSync(dir + "/log1.ndjson", kickoff("older" , "https://x/status/1"))
                writeFileSync(dir + "/log2.ndjson", kickoff("oldest", "https://x/status/1"))
                writeFileSync(dir + "/other.ndjson", kickoff("unrelated", "https://x/status/3"))
                expect(findExportId(dir + "/log.ndjson", "https://x/status/2")).to.equal("newest")
                expect(findExportId(dir + "/log.ndjson", "https://x/status/1")).to.equal("older")
                expect(findExportId(dir + "/log.ndjson", "https://x/status/3")).to.be.null()
                expect(findExportId(dir + "/missing/log.ndjson", "https://x/status/1")).to.be.null()
            } finally {
                rmSync(dir, { recursive: true, force: true })
            }
        })
    })
})
