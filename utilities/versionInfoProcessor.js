const { getJSONContentFromFile } = require("./fileUtility");
const { generateVersionFile } = require("./versionFileGenerator");
const path = require("path");

const version = {
  version: {},
};

const extractChatbotServerVersion = () => {
  const versionFilePath = path.resolve(process.cwd(), "version.json");
  return getJSONContentFromFile(versionFilePath, {});
};

const extractCustomerClientVersion = () => {
  const versionFilePath = path.resolve(process.cwd(), "build", "version.json");
  return getJSONContentFromFile(versionFilePath, {});
};

const getVersionData = () => version;

const init = () => {
  generateVersionFile();
  version.version = extractChatbotServerVersion();
  console.log("[Version Data]", version);
};

module.exports = {
  init,
  getVersionData,
};