"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = CLIReporter;
const utils_1 = require("../lib/utils");
require("colors");
function CLIReporter(client) {
    let downloadStart;
    let manifestPages = 0;
    function onKickOffStart() {
        console.log("Kick-off started");
    }
    function onKickOffEnd() {
        console.log("Kick-off completed");
    }
    function onAuthorize() {
        (0, utils_1.print)("Got new access token").commit();
    }
    function onExportStart(status) {
        if (!downloadStart) {
            (0, utils_1.print)(status.message);
        }
        (0, utils_1.print)(`Status endpoint: ${status.statusEndpoint}`).commit();
    }
    function onExportRetry(details) {
        (0, utils_1.print)(`${details.message}. Retrying in ${(0, utils_1.formatDuration)(details.delay)} (attempt ${details.attempt} of ${details.limit})`).commit();
    }
    function onExportPage(page, url) {
        manifestPages++;
    }
    function onExportProgress(status) {
        if (!downloadStart) {
            (0, utils_1.print)(status.message);
        }
    }
    // function onExportComplete(manifest: Types.ExportManifest) {
    //     // console.log("Export manifest: ", manifest)
    //     // console.log("")
    //     print.commit()
    // }
    function onDownloadStart() {
        if (!downloadStart)
            downloadStart = Date.now();
    }
    function onDownloadProgress(downloads) {
        // let downloadedChunks  = 0
        let downloadedBytes = 0;
        let uncompressedBytes = 0;
        let downloadedFiles = 0;
        let resources = 0;
        let totalAttachments = 0;
        let totalFiles = downloads.length;
        downloads.forEach(d => {
            // summary.downloadedChunks  += d.downloadedChunks
            downloadedBytes += d.downloadedBytes;
            uncompressedBytes += d.uncompressedBytes;
            resources += d.resources;
            totalAttachments += d.attachments;
            if (d.completed) {
                downloadedFiles += 1;
            }
        });
        const lines = [
            "",
            "Downloading exported files".bold + `: ${(0, utils_1.generateProgress)(Math.round(downloadedFiles / totalFiles * 100), 30)}`,
            `          Downloaded Files: ${downloadedFiles} of ${totalFiles}`,
            `            FHIR Resources: ${resources.toLocaleString()}`,
            `               Attachments: ${totalAttachments.toLocaleString()}${client.options.downloadAttachments === false ? " (attachments skipped)" : ""}`,
            `           Downloaded Size: ${(0, utils_1.humanFileSize)(downloadedBytes)}`,
            `            Manifest Pages: ${manifestPages}`,
        ];
        if (uncompressedBytes != downloadedBytes) {
            lines.push(`         Uncompressed Size: ${(0, utils_1.humanFileSize)(uncompressedBytes)}`, `         Compression ratio: 1/${(uncompressedBytes && downloadedBytes ? Math.round(uncompressedBytes / downloadedBytes) : 1)}`);
        }
        lines.push("");
        (0, utils_1.print)(lines);
    }
    function onDownloadComplete() {
        if (downloadStart) {
            console.log(`Download completed in ${(0, utils_1.formatDuration)(Date.now() - downloadStart)}`);
        }
        else {
            console.log("Download completed. No files were downloaded");
        }
    }
    function onError(error) {
        console.error(error);
    }
    client.on("authorize", onAuthorize);
    client.on("kickOffStart", onKickOffStart);
    client.on("kickOffEnd", onKickOffEnd);
    client.on("exportStart", onExportStart);
    client.on("exportProgress", onExportProgress);
    client.on("exportRetry", onExportRetry);
    client.on("exportPage", onExportPage);
    // client.on("exportComplete"      , onExportComplete  )
    client.on("downloadStart", onDownloadStart);
    client.on("downloadProgress", onDownloadProgress);
    client.on("allDownloadsComplete", onDownloadComplete);
    client.on("error", onError);
    return {
        detach() {
            client.off("authorize", onAuthorize);
            client.off("kickOffStart", onKickOffStart);
            client.off("kickOffEnd", onKickOffEnd);
            client.off("exportStart", onExportStart);
            client.off("exportProgress", onExportProgress);
            client.off("exportRetry", onExportRetry);
            client.off("exportPage", onExportPage);
            // client.off("exportComplete"      , onExportComplete  )
            client.off("downloadStart", onDownloadStart);
            client.off("downloadProgress", onDownloadProgress);
            client.off("allDownloadsComplete", onDownloadComplete);
            client.off("error", onError);
        }
    };
}
