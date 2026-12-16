"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.findExportId = findExportId;
exports.createLogger = createLogger;
const winston_1 = require("winston");
const path_1 = require("path");
const fs_1 = require("fs");
const crypto_1 = __importDefault(require("crypto"));
const utils_1 = require("../lib/utils");
const { combine, timestamp, uncolorize, printf } = winston_1.format;
/**
 * Finds the exportId of the run that started the export with the given status
 * endpoint, by looking for its kickoff entry in the log file and in the older
 * files the logger rotated out (log1.ndjson, log2.ndjson...). Returns null if
 * there is no such entry.
 */
function findExportId(logPath, statusEndpoint) {
    const dir = (0, path_1.dirname)(logPath);
    const ext = (0, path_1.extname)(logPath);
    const name = (0, path_1.basename)(logPath, ext);
    const isLogFile = new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\d*" + ext.replace(".", "\\.") + "$");
    let files;
    try {
        files = (0, fs_1.readdirSync)(dir).filter(f => isLogFile.test(f));
    }
    catch {
        return null;
    }
    // Only the newest kickoff counts, in case the same status endpoint was
    // ever reused. Rotated files hold older entries than the current one, and
    // the higher the number the older.
    const age = (f) => parseInt(f.slice(name.length, f.length - ext.length) || "0", 10);
    files.sort((a, b) => age(a) - age(b));
    for (const file of files) {
        let lines;
        try {
            lines = (0, fs_1.readFileSync)((0, path_1.join)(dir, file), "utf8").split("\n");
        }
        catch {
            continue;
        }
        for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i];
            if (!line.includes('"kickoff"') || !line.includes(statusEndpoint)) {
                continue;
            }
            try {
                const entry = JSON.parse(line);
                const detail = entry.eventDetail || {};
                // statusEndpoint is logged since v1.4.0. Older kickoff entries
                // only have it as a response header, if those were logged.
                const headers = detail.responseHeaders || {};
                const location = detail.statusEndpoint || headers["content-location"] || headers["Content-Location"];
                if (entry.eventId === "kickoff" && entry.exportId && location === statusEndpoint) {
                    return entry.exportId;
                }
            }
            catch {
                // Not a log entry we can read. Skip it.
            }
        }
    }
    return null;
}
function createLogger(destination, options = {}, 
/**
 * The status endpoint of an export that is being resumed. Its entries
 * are then logged with the exportId of the run that started it, if that
 * is found in the log, so that the runs can be told apart from other
 * exports and stitched together.
 */
resumeStatusEndpoint) {
    // Determine log file location
    let log_path = options.file;
    // Fall back to destination if the log file isn't explicitly set
    if (!log_path) {
        const normalDest = (0, utils_1.normalizeDestination)(destination);
        if (normalDest && normalDest.startsWith(path_1.sep)) {
            // Destination is a local folder, we can just drop the log there
            log_path = (0, path_1.resolve)(normalDest, "log.ndjson");
        }
        else {
            // Destination is empty or a URL. Fall back to hardcoded path
            log_path = (0, path_1.resolve)(__dirname, "../../downloads/log.ndjson");
            console.log("Writing log to", log_path); // tell user where we put it
        }
    }
    let exportId = resumeStatusEndpoint ? findExportId(log_path, resumeStatusEndpoint) : null;
    if (resumeStatusEndpoint) {
        console.log(exportId ?
            `Resuming export ${exportId} in the log` :
            "Could not find the kickoff of this export in the log. It will be logged as a separate export.");
    }
    exportId ||= crypto_1.default.randomBytes(10).toString("hex");
    return (0, winston_1.createLogger)({
        silent: options.enabled === false,
        transports: [
            new winston_1.transports.File({
                filename: log_path,
                maxFiles: 5,
                maxsize: 1024 * 1024 * 50,
                tailable: true,
                level: "silly",
                eol: "\n"
            })
        ],
        format: combine(timestamp({ format: "isoDateTime" }), uncolorize(), printf(info => JSON.stringify({
            ...options.metadata,
            exportId,
            timestamp: info.timestamp,
            eventId: info.eventId,
            eventDetail: info.eventDetail
        })))
    });
}
