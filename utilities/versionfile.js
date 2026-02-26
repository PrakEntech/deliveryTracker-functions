import { init as initVersion, getVersionData } from "./versionInfoProcessor.js";
import { logVersionInfo } from "./versionLogger.js";

await initVersion();
const versionData = getVersionData();
logVersionInfo(versionData);
