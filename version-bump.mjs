import { existsSync, readFileSync, writeFileSync } from "fs";

// Runs from npm's "version" lifecycle script, so npm_package_version already
// holds the bumped version. manifest.json and versions.json are what Obsidian
// reads, so both have to follow package.json.
const targetVersion = process.env.npm_package_version;

if (!targetVersion) {
    console.error("Error: npm_package_version is not set. Run this script via 'npm run version'.");
    process.exit(1);
}

let manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const { minAppVersion } = manifest;
manifest.version = targetVersion;
writeFileSync("manifest.json", JSON.stringify(manifest, null, "\t"));

let versions = JSON.parse(readFileSync("versions.json", "utf8"));
versions[targetVersion] = minAppVersion;
writeFileSync("versions.json", JSON.stringify(versions, null, "\t"));

// Keep the in-app What's New dialog keyed to the same version.
try {
    const whatsNewPath = "src/whatsNew.ts";
    const text = readFileSync(whatsNewPath, "utf8");
    writeFileSync(
        whatsNewPath,
        text.replace(/WHATS_NEW_VERSION\s*=\s*['"][^'"]+['"]/, `WHATS_NEW_VERSION = '${targetVersion}'`),
    );
} catch { /* whatsNew module optional for tooling-only bumps */ }

// Keep each release-notes file to a single current-version block.
for (const notesPath of ["RELEASE_NOTES.md", "RELEASE_NOTES.zh-CN.md"]) {
    if (!existsSync(notesPath)) continue;
    try {
        const notes = readFileSync(notesPath, "utf8");
        const lines = notes.split("\n");
        let secondHeading = -1;
        let seen = 0;
        for (let i = 0; i < lines.length; i++) {
            if (/^#\s+\d+\.\d+\.\d+/.test(lines[i])) {
                seen++;
                if (seen === 2) { secondHeading = i; break; }
            }
        }
        if (secondHeading !== -1) {
            const trimmed = lines.slice(0, secondHeading).join("\n").replace(/\s+$/, "") + "\n";
            writeFileSync(notesPath, trimmed);
        }
    } catch { /* nothing to trim */ }
}
