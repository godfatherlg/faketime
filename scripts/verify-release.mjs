import { readFileSync } from 'node:fs';

const expected = process.argv[2] || process.env.GITHUB_REF_NAME;
const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const versions = JSON.parse(readFileSync('versions.json', 'utf8'));
const version = expected || manifest.version;
const problems = [];

if (!/^\d+\.\d+\.\d+$/.test(version)) problems.push(`version '${version}' is not x.y.z`);
if (manifest.version !== version) problems.push(`manifest.version ${manifest.version} != ${version}`);
if (pkg.version !== version) problems.push(`package.json version ${pkg.version} != ${version}`);
if (versions[version] !== manifest.minAppVersion) {
    problems.push(`versions.json[${version}] (${versions[version]}) != minAppVersion ${manifest.minAppVersion}`);
}
const whatsNew = readFileSync('src/whatsNew.ts', 'utf8');
const whatsNewVersion = /WHATS_NEW_VERSION\s*=\s*['"]([^'"]+)['"]/.exec(whatsNew)?.[1];
if (whatsNewVersion !== version) problems.push(`WHATS_NEW_VERSION ${whatsNewVersion} != ${version}`);

if (!process.argv.includes('--skip-notes')) {
    for (const file of ['RELEASE_NOTES.md', 'RELEASE_NOTES.zh-CN.md']) {
        const firstLine = readFileSync(file, 'utf8').split(/\r?\n/)[0].trim();
        if (firstLine !== `# ${version}`) problems.push(`${file} first line '${firstLine}' != '# ${version}'`);
    }
}

if (problems.length > 0) {
    console.error('Release metadata verification failed:');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
}
console.log(`Release metadata OK for ${version} (minAppVersion ${manifest.minAppVersion}).`);
