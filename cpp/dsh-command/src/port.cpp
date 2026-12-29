// Port of src.commands.command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module command;
namespace command {
namespace {
using cppan::Json;
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  const bool negative = value < 0.0;
  double magnitude = negative ? -value : value;
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), magnitude);
  if (result.ec != std::errc()) return "NaN";
  const std::string raw(buffer, result.ptr);
  std::string mantissa = raw;
  int exponent = 0;
  const std::size_t epos = raw.find_first_of("eE");
  if (epos != std::string::npos) {
    mantissa = raw.substr(0, epos);
    exponent = std::stoi(raw.substr(epos + 1));
  }
  int digits_before = 0;
  std::string digits;
  bool seen_dot = false;
  for (char ch : mantissa) {
    if (ch == '.') { seen_dot = true; continue; }
    digits.push_back(ch);
    if (!seen_dot) ++digits_before;
  }
  while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
  const int k = static_cast<int>(digits.size());
  const int n = exponent + digits_before;
  std::string out;
  if (k <= n && n <= 21) {
    out = digits + std::string(static_cast<std::size_t>(n - k), '0');
  } else if (0 < n && n <= 21) {
    out = digits.substr(0, static_cast<std::size_t>(n)) + "." + digits.substr(static_cast<std::size_t>(n));
  } else if (-6 < n && n <= 0) {
    out = "0." + std::string(static_cast<std::size_t>(-n), '0') + digits;
  } else {
    out = digits.substr(0, 1);
    if (digits.size() > 1) out += "." + digits.substr(1);
    out += "e";
    out += (n - 1 >= 0 ? "+" : "");
    out += std::to_string(n - 1);
  }
  return negative ? "-" + out : out;
}
struct StringResult {
  std::string text;
  bool error = false;
};
[[nodiscard]] StringResult js_string(const Json& value, bool array_item) {
  if (value.is_null()) return array_item ? StringResult{} : StringResult{"null", false};
  if (value.is_bool()) return StringResult{value.as_bool() ? "true" : "false", false};
  if (value.is_string()) return StringResult{value.as_string(), false};
  if (value.is_number()) return StringResult{js_number(value.as_number()), false};
  if (value.is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value.as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value.as_array()[i];
      if (item.is_null()) continue;
      StringResult part = js_string(item, true);
      if (part.error) return part;
      out += part.text;
    }
    return StringResult{std::move(out), false};
  }
  if (value.find("toString") != nullptr) return StringResult{"", true};
  return StringResult{"[object Object]", false};
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> helpText(const cppan::Json& promptCommandPrefix) {
  const StringResult prefix = js_string(promptCommandPrefix, false);
  if (prefix.error) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot convert object to primitive value"});
  }
  return std::string(R"DSHHELP(dsh-pi commands:

Status and diagnostics
  /dsh                     status (files, counts, enabled surfaces)
  /dsh config              effective host and TUI config
  /dsh context             injected prompt budget and gated keywords
  /dsh advisor [on|off|status]  second-model reviewer for finished turns
  /dsh judge [on|off|status]  TypeSafe answerer for approvals and choice questions
  /dsh ocr [status|auto|native|mineru|paddle|off]  configure OCR providers and media modes
  /dsh search [status|on|off|provider|engines|mode]  configure web search providers and engines
  /dsh reload              re-read /)DSHHELP") + prefix.text + R"DSHHELP(<name> commands and the skill catalog
  /dsh doctor              diagnose the installed profile
  /dsh hub                 open the DSH Hub panel
  /dsh stats               open the DSH Stats scene
  /dsh help                this text

Rules
  /dsh rules               list project and user rules
  /dsh rule <text>         append a project rule
  /dsh rule --user <text>  append a user rule
  /dsh rule --remove <n>   delete rule n (add --user for the user file)
  /dsh rule --edit <n> <text>  replace rule n (add --user for the user file)
  /dsh clear [project|user|all]

Memory
  /dsh memory              status, counts, paths and prompt budget
  /dsh memory list [project|user]
  /dsh memory add [--user] <text>
  /dsh memory search <query>   all whitespace-separated terms must match
  /dsh memory remove <n> [--user]
  /dsh memory edit <n> [--user] <text>
  /dsh memory clear [project|user|all]
  /dsh memory export [project|user|all] [path]
  /dsh memory import <path> [--user]

Workflows
  /dsh review [target]     prioritized code review of the working tree or target
  /dsh commit [--execute]  draft atomic commits; --execute applies the plan
  /dsh handoff [note]      write handoff.md in workspace data for the next agent

Skills and persona
  /dsh skills [name]       list bundled/discovered skills; name for detail
  /dsh persona             print the effective working style
  /dsh keywords            list magic keywords and their tool gating

Self-evolution
  /dsh evolve status       service probe, targets, candidates and auto loop
  /dsh evolve propose <target> [feedback]   stage a pending candidate
  /dsh evolve approve <id> / reject <id>    independent approval gate
  /dsh evolve apply <id> / rollback <id>    write or restore approved candidates
  /dsh evolve help         full subcommand reference

Subagents
  /dsh-agents list|show|send|interrupt   human controls for the subagent tree

In the terminal, Tab completes these subcommands and their arguments; /help <command> describes one command.

Rules are plain Markdown bullets; max 500 characters each.
Memory entries are one-line facts; max 1000 characters each, all search terms required.
Flags come before the text; use -- before text that starts with a dash.
Magic keywords in a prompt: ultrathink, chillax (cancels ultrathink), orchestrate, workflowz, jevify.
Conditional rule: - [when: deploy|release] <text> (injected only when the prompt contains a term).
The model can manage the same rules and memory with the dsh_rule and dsh_memory tools.
Ask the model to use dsh_ocr to upload a workspace document for text recognition. See /dsh config for OCR settings.)DSHHELP";
}
}  // namespace command
