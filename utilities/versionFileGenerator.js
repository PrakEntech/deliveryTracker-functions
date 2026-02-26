
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { getJSONContentFromFile } = require('./fileUtility');

const getGitHash = () => {
    try {
        return execSync('git rev-parse --short HEAD').toString().trim();
    } catch (error) {
        const stderr = error.stderr ? error.stderr.toString().trim() : '';
        console.log(`Error While Extracting Git Hash`, stderr);
        return null;
    }
}

const getGitTag = () => {
    try {
        return execSync('git describe --tags --abbrev=0').toString().trim();
    } catch (error) {
        const stderr = error.stderr ? error.stderr.toString().trim() : '';
        console.log(`Error While Extracting Git Tag`, stderr);
        return null;
    }
}

const getGitLatestCommitDate = () => {
    try {
        return execSync('git log -1 --format=%cI').toString().trim();
    } catch (error) {
        const stderr = error.stderr ? error.stderr.toString().trim() : '';
        console.log(`Error While Extracting Git latest commit date`, stderr);
        return null;
    }
}

const getGitLatestCommitAuthorName = () => {
    try {
        return execSync('git log -1 --format=%an').toString().trim();
    } catch (error) {
        const stderr = error.stderr ? error.stderr.toString().trim() : '';
        console.log(`Error While Extracting Git latest commit Authorname`, stderr);
        return null;
    }
}

const getGitLatestCommitAuthorEmail = () => {
    try {
        return execSync('git log -1 --format=%ae').toString().trim();
    } catch (error) {
        const stderr = error.stderr ? error.stderr.toString().trim() : '';
        console.log(`Error While Extracting Git latest commit Author Email`, stderr);
        return null;
    }
}

const getGitBranch = () => {
    try {
        return execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
    } catch (error) {
        const stderr = error.stderr ? error.stderr.toString().trim() : '';
        console.log(`Error While Extracting Git Branch`, stderr);
        return null;
    }
}

const getGitCommitHashFull = () => {
    try {
        return execSync('git rev-parse HEAD').toString().trim();
    } catch (error) {
        const stderr = error.stderr ? error.stderr.toString().trim() : '';
        console.log(`Error While Extracting Full Git Commit Hash`, stderr);
        return null;
    }
}

const getGitInfo = () => {
    try {
        const gitHash = getGitHash();
        const gitHashFull = getGitCommitHashFull();
        const gitCommitDateRaw = getGitLatestCommitDate();
        const gitCommitDate = new Date(gitCommitDateRaw).toISOString();

        const gitAuthorName = getGitLatestCommitAuthorName();
        const gitAuthorEmail = getGitLatestCommitAuthorEmail();

        let gitTag = getGitTag();
        const gitBranch = getGitBranch();

        return {
            gitHash,
            gitHashFull,
            gitCommitDate,
            gitAuthorName,
            gitAuthorEmail,
            gitTag,
            gitBranch
        };
    } catch (error) {
        console.log('Error While Collecting Git Info', error);
        return {};
    }
}

let extractVersion = (versionString) => {
    if (typeof versionString !== 'string') return null;
    const versionPattern = /(\d+)\.(\d+)\.(\d+)/;
    const match = versionString.match(versionPattern);

    if (match) {
        const major = parseInt(match[1], 10);
        const minor = parseInt(match[2], 10);
        const patch = parseInt(match[3], 10);
        return `${major}.${minor}.${patch}`;
    }
    return null;
}

const getPackageInfo = () => {
  const FilePath = path.resolve(__dirname, '..', 'functions', 'package.json');
  const Data = getJSONContentFromFile(FilePath);
  const packageJsonVersion = Data.version;
  return { packageJsonVersion };
}

const generateVersionFile = () => {
    const gitInfo = getGitInfo();
    const pkgInfo = getPackageInfo();

    let version = gitInfo.gitTag || pkgInfo.packageJsonVersion || null;

    const buildDate = new Date().toISOString();
    const nodejsVersion = process.version;

    const versionData = {
        ...pkgInfo,
        ...gitInfo,
        nodejsVersion,
        version,
        buildDate,
    };

    const versionJsonPath = path.resolve(__dirname, '..', 'version.json');
    fs.writeFileSync(versionJsonPath, JSON.stringify(versionData, null, 2), 'utf8');
    console.log(`Wrote version info to ${versionJsonPath}`);
    console.log('[CBS][Version Data]', versionData);
};

module.exports.generateVersionFile = generateVersionFile;