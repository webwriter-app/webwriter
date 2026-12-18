import { defineMessages, languageOf, loadMessages } from "../../messages.js";
import catalogs from "./catalogs.js";
const sharedMessages = defineMessages(
  {
    fileTooLarge: (size) => `The file is too large. The maximum size is ${size}.`,
    cancelled: "Cancelled.",
    notAllowed: "Cancelled. This is no longer allowed here."
  },
  catalogs
);
async function checkFileSize(host, file, limitMiB = 1) {
  if (!Number.isFinite(limitMiB) || limitMiB <= 0) throw new RangeError("Invalid file size limit");
  if (file.size <= limitMiB * 1024 * 1024) return;
  const messages = await loadMessages(sharedMessages, languageOf(host)).catch(() => sharedMessages.defaults);
  throw new Error(messages.fileTooLarge(`${limitMiB} MiB`));
}
export {
  checkFileSize,
  sharedMessages
};
