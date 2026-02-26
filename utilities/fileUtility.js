const fs = require("fs");
const path = require("path");

const getAllFilePathOfType = (dirLocation, type) => {
  let filePaths = [];
  try {
    let files = fs.readdirSync(dirLocation);

    if (Array.isArray(files) && files.length > 0) {
      files.forEach((file) => {
        const fullPath = `${dirLocation}/${file}`;
        let stat = fs.statSync(fullPath);

        if (stat.isDirectory()) {
          let nestedFiles = getAllFilePathOfType(fullPath, type);
          filePaths = nestedFiles != null ? filePaths.concat(nestedFiles) : filePaths;
        } else if (file.split(".").pop() === type) {
          filePaths.push(fullPath);
        }
      });
    }
  } catch (error) {
    console.error(error);
  }
  return filePaths;
};

const getAllPathOfJSONFiles = (dirLocation) => {
  return getAllFilePathOfType(dirLocation, "json");
};

const getFileName = (filePath) => {
  return path.basename(filePath);
};

const getContentFromFile = (filePath) => {
  return fs.readFileSync(filePath);
};

const getJSONContentFromFile = (filePath, defaultReturn = {}) => {
  try {
    return JSON.parse(getContentFromFile(filePath));
  } catch (error) {
    console.log("[getJSONContentFromFile]", {
      filePath,
      error,
    });
    return defaultReturn;
  }
};

const createEmptyFileIfDoesNotExists = (filePath, defaultContent) => {
  try {
    if (fs.existsSync(filePath)) return;

    // Get the directory path
    const dirPath = path.dirname(filePath);

    // Create the parent directory if it does not exist
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }

    // Checking Default Content
    defaultContent = defaultContent != null ? defaultContent : "";

    // Create an empty file
    fs.writeFileSync(filePath, `${defaultContent}`);
    console.log(`Empty file created at: ${filePath}`);
  } catch (error) {
    console.error(`Error creating file: ${error.message}`);
  }
};

exports.getAllFilePathOfType = getAllFilePathOfType;
exports.getAllPathOfJSONFiles = getAllPathOfJSONFiles;
exports.getFileName = getFileName;
exports.getContentFromFile = getContentFromFile;
exports.getJSONContentFromFile = getJSONContentFromFile;
exports.createEmptyFileIfDoesNotExists = createEmptyFileIfDoesNotExists;