// Port of src.commands.workflow-commands (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/workflow_support.hpp"
module workflow_commands;
namespace workflow_commands {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first)
              : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    std::size_t probe = start;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    start = probe;
  }
  while (end > start) {
    std::size_t begin = end - 1;
    while (begin > start && (static_cast<unsigned char>(text[begin]) & 0xC0) == 0x80) --begin;
    std::size_t probe = begin;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || probe != end || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    end = begin;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] bool is_string_eq(const Json& value, std::string_view expected) {
  return value.is_string() && value.as_string() == expected;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> isWorkflowCommand(std::string_view value) {
  return Json::boolean(value == "review" || value == "commit" || value == "handoff");
}
[[nodiscard]] cppan::Result<cppan::Json> workflowPreflight(const cppan::Json& command, std::string_view rawInput, const cppan::Json& state) {
  const std::string target = trim_js(rawInput);
  const bool is_commit = is_string_eq(command, "commit");
  const bool is_review = is_string_eq(command, "review");
  if (is_string_eq(state, "not-repo")) {
    if (is_commit) return Json::string("Not a git repository: /dsh commit needs one.");
    if (is_review && target.empty()) {
      return Json::string("Not a git repository: /dsh review needs one, or pass a path to review files directly.");
    }
    return opaque_undefined();
  }
  if (!is_string_eq(state, "clean")) return opaque_undefined();
  if (is_commit) return Json::string("Nothing to commit: the working tree is clean.");
  if (is_review && target.empty()) {
    return Json::string("Nothing to review: the working tree is clean. Pass a target (a revision, range, or path) or make a change first.");
  }
  return opaque_undefined();
}
namespace {
using cppan::Json;
[[nodiscard]] bool wf_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::string wf_trim(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end && (static_cast<unsigned char>(text[start]) <= 0x20 || text[start] == 0x7f)) ++start;
  while (end > start && (static_cast<unsigned char>(text[end - 1]) <= 0x20 || text[end - 1] == 0x7f)) --end;
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string one_line_text(std::string_view input) {
  std::string out;
  bool pending_space = false;
  for (unsigned char ch : input) {
    if (ch <= 0x1f || (ch >= 0x7f && ch <= 0x9f)) { if (!out.empty()) pending_space = true; continue; }
    if (ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v') { if (!out.empty()) pending_space = true; continue; }
    if (pending_space) { out.push_back(' '); pending_space = false; }
    out.push_back(static_cast<char>(ch));
  }
  // handle multi-byte unicode spaces minimally: collapse runs of bytes from UTF-8 nbsp etc not needed for ASCII tests
  if (dshfs::utf16_length(out) > 240) {
    std::size_t units = 0, index = 0;
    while (index < out.size()) {
      const unsigned char first = static_cast<unsigned char>(out[index]);
      const std::size_t len = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
      const std::size_t add = len == 4 ? 2 : 1;
      if (units + add > 239) break;
      units += add;
      index += len;
    }
    out = out.substr(0, index) + "…";
  }
  return out;
}
[[nodiscard]] std::string render_wf_prompt(const std::string& name, const std::vector<std::pair<std::string, std::string>>& values) {
  auto tmpl = dshfs::read_prompt_template(name);
  if (!tmpl.has_value()) throw cppan::PortError{"Error", "dsh-pi: packaged prompt prompts/" + name + ".md is missing"};
  std::string text = *tmpl;
  for (const auto& [key, value] : values) text = dshfs::replace_all_text(text, "{{" + key + "}}", value);
  return text;
}
}  // namespace

[[nodiscard]] cppan::Result<std::string> workflowPrompt(const cppan::Json& command, std::string_view rawInput, const cppan::Json& cwd, const cppan::Json& dshHome) {
  try {
    const std::string cmd = command.is_string() ? command.as_string() : "";
    const std::string input = one_line_text(rawInput);
    if (cmd == "review") {
      const std::string scope = input.empty()
        ? "the uncommitted working tree (staged and unstaged)"
        : "\"" + input + "\" (interpret it as a git revision, range, path, or flag)";
      return render_wf_prompt("workflow-review", {{"scope", scope}});
    }
    if (cmd == "commit") {
      const std::string note = input;
      bool execute = false;
      {
        // detect (^|\s)--execute(\s|$)
        for (std::size_t pos = note.find("--execute"); pos != std::string::npos; pos = note.find("--execute", pos + 1)) {
          const bool left_ok = pos == 0 || std::isspace(static_cast<unsigned char>(note[pos - 1]));
          const std::size_t end = pos + 9;
          const bool right_ok = end >= note.size() || std::isspace(static_cast<unsigned char>(note[end]));
          if (left_ok && right_ok) { execute = true; break; }
        }
      }
      std::string cleaned = input;
      if (execute) {
        // remove each global occurrence with surrounding whitespace like regex replace /(^|\s)--execute(\s|$)/gu -> ' '
        std::string stripped;
        std::size_t i = 0;
        while (i < cleaned.size()) {
          if (i + 9 <= cleaned.size() && cleaned.compare(i, 9, "--execute") == 0) {
            const bool left_ok = i == 0 || std::isspace(static_cast<unsigned char>(cleaned[i - 1]));
            const bool right_ok = i + 9 == cleaned.size() || std::isspace(static_cast<unsigned char>(cleaned[i + 9]));
            if (left_ok && right_ok) {
              if (!stripped.empty() && !std::isspace(static_cast<unsigned char>(stripped.back()))) stripped.push_back(' ');
              i += 9;
              continue;
            }
          }
          stripped.push_back(cleaned[i]);
          ++i;
        }
        cleaned = one_line_text(stripped);
      }
      const std::string action = execute
        ? "The user explicitly asked to execute: after presenting the plan, run the commits with `git add`/`git commit` (never `--amend`, never push). Stop and report if a hook or conflict fails."
        : "Do not run `git commit` yet. Present the plan and ask the user to confirm; they can rerun `/dsh commit --execute` to apply it.";
      std::string prompt = render_wf_prompt("workflow-commit", {{"action", action}});
      if (!note.empty()) prompt += "\n\nAdditional note: " + cleaned;
      return prompt;
    }
    if (cmd == "handoff") {
      const std::string cwd_text = cwd.is_string() ? cwd.as_string() : ".";
      std::string dsh_value;
      if (dshHome.is_string()) dsh_value = dshHome.as_string();
      else if (dshHome.is_null()) dsh_value = "";
      else { const char* env = std::getenv("DSH_HOME"); dsh_value = env != nullptr ? env : ""; }
      const std::string file = dshfs::workspace_data_path_for(cwd_text, "handoff.md", std::string_view(dsh_value));
      const std::string file_json = cppan::dump(Json::string(file));
      std::string prompt = render_wf_prompt("workflow-handoff", {{"file", file_json}});
      if (!input.empty()) prompt += "\n\nAdditional note: " + input;
      return prompt;
    }
    return std::string();
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] bool isWorkflowCommandFast(std::string_view value) {
  return value == "review" || value == "commit" || value == "handoff";
}
[[nodiscard]] std::string_view workflowPromptFast(const cppan::Json& command, std::string_view rawInput,
                                                  const cppan::Json& cwd, const cppan::Json& dshHome) {
  if (command.is_string() && command.as_string() == "review" && rawInput.empty()) {
    static const std::string value = []() {
      const cppan::Result<std::string> built = workflowPrompt(cppan::Json::string("review"), "",
                                                              cppan::Json::null(), cppan::Json::null());
      return built.has_value() ? *built : std::string();
    }();
    return value;
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = workflowPrompt(command, rawInput, cwd, dshHome);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* workflowPreflightFast(const cppan::Json& command, std::string_view rawInput,
                                                       const cppan::Json& state) {
  if (state.is_null() && !command.is_string()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = workflowPreflight(command, rawInput, state);
  if (!built.has_value()) throw built.error();
  storage = *built;
  if (storage.is_object() && storage.as_object().size() == 1 &&
      storage.find("$opaque") != nullptr) return nullptr;
  return &storage;
}
}  // namespace workflow_commands
