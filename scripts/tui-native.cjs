// Resolved relative to the published ESM bundle via its createRequire.
const binding = `./dsh-tui.${process.platform}-${process.arch}.node`
module.exports = require(binding)
