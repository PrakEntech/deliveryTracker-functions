const logVersionInfo = (versionData) => {
  console.log("\n================ VERSION INFO ================");
  console.log("Package.json Version :", versionData.version.packageJsonVersion);
  console.log("Git Hash            :", versionData.version.gitHash);
  console.log("Git Hash (Full)     :", versionData.version.gitHashFull);
  console.log("Git Commit Date     :", versionData.version.gitCommitDate);
  console.log("Git Author Name     :", versionData.version.gitAuthorName);
  console.log("Git Author Email    :", versionData.version.gitAuthorEmail);
  console.log("Git Tag             :", versionData.version.gitTag);
  console.log("Git Branch          :", versionData.version.gitBranch);
  console.log("Node.js Version     :", versionData.version.nodejsVersion);
  console.log("Version             :", versionData.version.version);
  console.log("Build Date          :", versionData.version.buildDate);
  console.log("==============================================\n");
};

module.exports = { logVersionInfo };