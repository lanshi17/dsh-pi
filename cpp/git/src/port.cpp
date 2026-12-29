// Port of src.terminal.chat.git.git (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <optional>
#include <regex>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <cstdint>
#include <cstring>
#include <functional>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module git;
namespace git {
namespace {
using cppan::Json;
constexpr const char* GIT_USAGE = "/git [status|diff [--staged] [path]|log [n]]";
constexpr double GIT_LOG_DEFAULT = 20.0;
constexpr double GIT_LOG_MAX = 50.0;
constexpr std::size_t GIT_MAX_ENTRIES = 400;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
[[nodiscard]] std::string number_text(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  if (std::floor(value) == value && std::fabs(value) < 1e21) { char buf[64]; std::snprintf(buf, sizeof(buf), "%.0f", value); return buf; }
  char buf[64]; std::snprintf(buf, sizeof(buf), "%.15g", value); return buf;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_array()) { std::string out; bool first = true; for (const Json& item : value->as_array()) { if (!first) out += ","; first = false; out += js_string(&item); } return out; }
  return "[object Object]";
}
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 || cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const auto first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? first : (first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 1; off < length; ++off) { const auto next = static_cast<unsigned char>(text[index + off]); if ((next & 0xC0) != 0x80) return std::nullopt; cp = (cp << 6) | (next & 0x3F); }
  index += length;
  return cp;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) { std::size_t next = start; const auto cp = decode_utf8(text, next); if (!cp.has_value() || !is_ws_cp(*cp)) break; start = next; }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) { std::size_t next = cursor; const auto cp = decode_utf8(text, next); if (!cp.has_value()) { end = text.size(); break; } if (!is_ws_cp(*cp)) end = next; cursor = next; }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::vector<std::string> split_ws(std::string_view text) {
  std::vector<std::string> tokens;
  std::string current;
  for (std::size_t index = 0; index < text.size();) {
    const std::size_t start = index;
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { next = index + 1; }
    if (cp.has_value() && is_ws_cp(*cp)) { if (!current.empty()) { tokens.push_back(current); current.clear(); } }
    else current.append(text, start, next - start);
    index = next;
  }
  if (!current.empty()) tokens.push_back(current);
  return tokens;
}
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  for (const char ch : text) out.push_back(ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch - 'A' + 'a') : ch);
  return out;
}
[[nodiscard]] std::string format_count(double value, const char* singular, const char* plural = nullptr) {
  const std::string noun = value == 1.0 ? std::string(singular) : std::string(plural != nullptr ? plural : std::string(singular) + "s");
  return number_text(value) + " " + noun;
}
[[nodiscard]] Json section_row(const std::string& title) {
  return Json::object({{"text", Json::string(title)}, {"bold", Json::boolean(true)}, {"selectable", Json::boolean(false)}});
}
[[nodiscard]] Json blank_row() { return Json::object({{"text", Json::string("")}, {"selectable", Json::boolean(false)}}); }
[[nodiscard]] Json row(const std::string& text, const char* tone, bool selectable) {
  if (tone == nullptr) return Json::object({{"text", Json::string(text)}, {"selectable", Json::boolean(selectable)}});
  return Json::object({{"text", Json::string(text)}, {"tone", Json::string(tone)}, {"selectable", Json::boolean(selectable)}});
}
[[nodiscard]] std::string entry_text(const Json& entry) {
  std::string base = js_string(get(entry, "index")) + js_string(get(entry, "worktree")) + " " + js_string(get(entry, "path"));
  const Json* origin = get(entry, "origin");
  if (origin != nullptr) base += " ← " + js_string(origin);
  return base;
}
[[nodiscard]] bool entry_conflict(const Json& entry) {
  const std::string pair = js_string(get(entry, "index")) + js_string(get(entry, "worktree"));
  static const std::set<std::string> conflicts = {"AA", "DD", "AU", "UA", "DU", "UD", "UU"};
  return conflicts.count(pair) != 0;
}
struct Groups { std::vector<const Json*> conflicts, staged, unstaged, untracked; };
[[nodiscard]] Groups compute_groups(const Json& status) {
  if (status.is_null()) throw std::runtime_error("__ERR__Cannot read properties of null (reading 'entries')");
  const Json* entries = get(status, "entries");
  if (entries == nullptr) throw std::runtime_error("__ERR__Cannot read properties of undefined (reading 'filter')");
  if (entries->is_null()) throw std::runtime_error("__ERR__Cannot read properties of null (reading 'filter')");
  Groups out;
  for (const Json& entry : entries->as_array()) {
    const bool conflict = entry_conflict(entry);
    const Json* index = get(entry, "index");
    const Json* worktree = get(entry, "worktree");
    const bool index_space = index == nullptr || !index->is_string() ? false : index->as_string() == " ";
    const bool index_question = index == nullptr || !index->is_string() ? false : index->as_string() == "?";
    const bool worktree_space = worktree == nullptr || !worktree->is_string() ? false : worktree->as_string() == " ";
    if (conflict) out.conflicts.push_back(&entry);
    if (!conflict && !index_space && !index_question) out.staged.push_back(&entry);
    if (!conflict && !index_question && !worktree_space) out.unstaged.push_back(&entry);
    if (index_question) out.untracked.push_back(&entry);
  }
  return out;
}
[[nodiscard]] std::string branch_summary(const Json& status) {
  if (status.is_null()) throw std::runtime_error("__ERR__Cannot read properties of null (reading 'ahead')");
  const Json* ahead = get(status, "ahead");
  const Json* behind = get(status, "behind");
  const auto missing_zero = [](const Json* value) { return value == nullptr || !value->is_number() || value->as_number() != 0.0; };
  std::vector<std::string> parts;
  parts.push_back(js_string(get(status, "branch")));
  const Json* upstream = get(status, "upstream");
  if (upstream != nullptr) parts.push_back("→ " + js_string(upstream));
  if (missing_zero(ahead)) parts.push_back("ahead " + js_string(ahead));
  if (missing_zero(behind)) parts.push_back("behind " + js_string(behind));
  std::string out;
  for (std::size_t i = 0; i < parts.size(); ++i) { if (i > 0) out += " · "; out += parts[i]; }
  return out;
}
[[nodiscard]] std::string parse_status_header_branch(const std::string& header, std::optional<std::string>& upstream, double& ahead, double& behind) {
  const std::size_t bracket = header.find(" [");
  const std::string body = bracket == std::string::npos ? header : header.substr(0, bracket);
  std::string flags;
  if (bracket != std::string::npos) {
    const std::size_t last = header.rfind(']');
    if (last != std::string::npos && last >= bracket + 2) flags = header.substr(bracket + 2, last - (bracket + 2));
    else if (last == std::string::npos && bracket + 2 <= header.size()) flags = header.substr(bracket + 2, header.size() - bracket - 2);
  }
  ahead = 0.0; behind = 0.0;
  static const std::regex ahead_re(R"RE(ahead (\d+))RE");
  static const std::regex behind_re(R"RE(behind (\d+))RE");
  std::smatch match;
  if (std::regex_search(flags, match, ahead_re)) ahead = std::strtod(match[1].str().c_str(), nullptr);
  if (std::regex_search(flags, match, behind_re)) behind = std::strtod(match[1].str().c_str(), nullptr);
  if (body == "HEAD (no branch)") return "HEAD (detached)";
  const std::size_t dots = body.find("...");
  const std::string branch = dots == std::string::npos ? body : body.substr(0, dots);
  if (dots != std::string::npos) upstream = body.substr(dots + 3);
  else upstream = std::nullopt;
  if (upstream.has_value() && flags.find("gone") != std::string::npos) *upstream += " (gone)";
  return branch.empty() ? "unknown" : branch;
}
[[nodiscard]] bool js_number_token(const std::string& token, double& out) {
  if (token.size() > 2 && token[0] == '0' && (token[1] == 'x' || token[1] == 'X')) {
    char* end = nullptr;
    const unsigned long long value = std::strtoull(token.c_str() + 2, &end, 16);
    if (end == token.c_str() + 2 || *end != '\0') return false;
    out = static_cast<double>(value);
    return true;
  }
  if (token.empty()) return false;
  char* end = nullptr;
  const double value = std::strtod(token.c_str(), &end);
  if (end == token.c_str() || *end != '\0') return false;
  out = value;
  return true;
}
[[nodiscard]] bool safe_integer(double value) {
  return std::isfinite(value) && std::floor(value) == value && std::fabs(value) <= 9007199254740991.0;
}
[[nodiscard]] Json parse_diff_tokens(const std::vector<std::string>& tokens, std::size_t start) {
  bool staged = false, literal = false;
  std::optional<std::string> path;
  for (std::size_t i = start; i < tokens.size(); ++i) {
    const std::string& token = tokens[i];
    if (!literal && token == "--") { literal = true; continue; }
    if (!literal && (token == "--staged" || token == "--cached")) {
      if (staged) return Json::object({{"error", Json::string(std::string("Usage: ") + GIT_USAGE)}});
      staged = true; continue;
    }
    if (!literal && !token.empty() && token.front() == '-' && token != "-") {
      return Json::object({{"error", Json::string("Unknown /git diff flag \"" + token + "\". " + GIT_USAGE)}});
    }
    if (path.has_value()) return Json::object({{"error", Json::string(std::string("Usage: ") + GIT_USAGE)}});
    path = token;
  }
  Json::Object request;
  request.emplace_back("view", Json::string("diff"));
  request.emplace_back("staged", Json::boolean(staged));
  if (path.has_value()) request.emplace_back("path", Json::string(*path));
  request.emplace_back("limit", Json::real(GIT_LOG_DEFAULT));
  return Json::object({{"request", Json::object(std::move(request))}});
}
[[nodiscard]] Json parse_log_tokens(const std::vector<std::string>& tokens, std::size_t start) {
  const std::size_t count = tokens.size() - start;
  if (count == 0) return Json::object({{"request", Json::object({{"view", Json::string("log")}, {"staged", Json::boolean(false)}, {"limit", Json::real(GIT_LOG_DEFAULT)}})}});
  if (count > 1) return Json::object({{"error", Json::string(std::string("Usage: ") + GIT_USAGE)}});
  double limit = 0.0;
  const bool parsed = js_number_token(tokens[start], limit);
  if (!parsed || !safe_integer(limit) || limit < 1.0 || limit > GIT_LOG_MAX) {
    return Json::object({{"error", Json::string(std::string("Usage: ") + GIT_USAGE + " (log n is 1-50)")}});
  }
  return Json::object({{"request", Json::object({{"view", Json::string("log")}, {"staged", Json::boolean(false)}, {"limit", Json::real(limit)}})}});
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseGitRequest(std::string_view rawInput) {
  const std::vector<std::string> tokens = split_ws(trim_ws(rawInput));
  const std::string head = tokens.empty() ? "" : lower_ascii(tokens[0]);
  if (head.empty() || head == "status") {
    if (tokens.size() > 1) return Json::object({{"error", Json::string(std::string("Usage: ") + GIT_USAGE)}});
    return Json::object({{"request", Json::object({{"view", Json::string("status")}, {"staged", Json::boolean(false)}, {"limit", Json::real(GIT_LOG_DEFAULT)}})}});
  }
  if (head == "diff") return parse_diff_tokens(tokens, 1);
  if (head == "log") return parse_log_tokens(tokens, 1);
  const std::string shown = tokens.empty() ? "" : tokens[0];
  return Json::object({{"error", Json::string("Unknown /git view \"" + shown + "\". " + GIT_USAGE)}});
}
[[nodiscard]] cppan::Result<cppan::Json> parseGitStatus(std::string_view stdout) {
  std::vector<std::string> records;
  std::size_t start = 0;
  while (start <= stdout.size()) {
    const std::size_t nul = stdout.find('\0', start);
    if (nul == std::string_view::npos) { records.emplace_back(stdout.substr(start)); break; }
    records.emplace_back(stdout.substr(start, nul - start));
    start = nul + 1;
  }
  std::string branch;
  std::optional<std::string> upstream;
  double ahead = 0.0, behind = 0.0;
  Json::Array entries;
  for (std::size_t index = 0; index < records.size(); ++index) {
    const std::string& record = records[index];
    if (record.empty()) continue;
    if (record.size() >= 3 && record.compare(0, 3, "## ") == 0) {
      branch = parse_status_header_branch(record.substr(3), upstream, ahead, behind);
      continue;
    }
    const char index_letter = record.empty() ? ' ' : record[0];
    const char worktree_letter = record.size() > 1 ? record[1] : ' ';
    const std::string path = record.size() > 3 ? record.substr(3) : "";
    const bool rename = index_letter == 'R' || index_letter == 'C' || worktree_letter == 'R' || worktree_letter == 'C';
    if (rename) {
      std::optional<std::string> origin;
      if (index + 1 < records.size()) { origin = records[index + 1]; ++index; }
      Json::Object entry;
      entry.emplace_back("index", Json::string(std::string(1, index_letter)));
      entry.emplace_back("worktree", Json::string(std::string(1, worktree_letter)));
      entry.emplace_back("path", Json::string(path));
      if (origin.has_value()) entry.emplace_back("origin", Json::string(*origin));
      entries.push_back(Json::object(std::move(entry)));
    } else {
      entries.push_back(Json::object({{"index", Json::string(std::string(1, index_letter))}, {"worktree", Json::string(std::string(1, worktree_letter))}, {"path", Json::string(path)}}));
    }
  }
  Json::Object result;
  result.emplace_back("branch", Json::string(branch.empty() ? "unknown" : branch));
  if (upstream.has_value()) result.emplace_back("upstream", Json::string(*upstream));
  result.emplace_back("ahead", Json::real(ahead));
  result.emplace_back("behind", Json::real(behind));
  result.emplace_back("entries", Json::array(std::move(entries)));
  return js_numbers(Json::object(std::move(result)));
}
[[nodiscard]] cppan::Result<cppan::Json> gitStatusGroups(const cppan::Json& status) {
  try {
    const Groups groups = compute_groups(status);
    const auto to_array = [](const std::vector<const Json*>& entries) {
      Json::Array out; for (const Json* entry : entries) out.push_back(js_numbers(*entry)); return Json::array(std::move(out));
    };
    return Json::object({{"conflicts", to_array(groups.conflicts)}, {"staged", to_array(groups.staged)}, {"unstaged", to_array(groups.unstaged)}, {"untracked", to_array(groups.untracked)}});
  } catch (const std::runtime_error& error) {
    const std::string message(error.what());
    if (message.starts_with("__ERR__")) return cppan::unexpected(cppan::PortError{"TypeError", message.substr(7)});
    throw;
  }
}
[[nodiscard]] cppan::Result<std::string> branchSummary(const cppan::Json& status) {
  try { return branch_summary(status); }
  catch (const std::runtime_error& error) {
    const std::string message(error.what());
    if (message.starts_with("__ERR__")) return cppan::unexpected(cppan::PortError{"TypeError", message.substr(7)});
    throw;
  }
}
[[nodiscard]] cppan::Result<cppan::Json> statusRows(const cppan::Json& status) {
  try {
    const Groups groups = compute_groups(status);
    const std::string branch_text = branch_summary(status);
    const std::string changes = format_count(static_cast<double>(groups.staged.size()), "staged", "staged") + " · " +
      format_count(static_cast<double>(groups.unstaged.size()), "unstaged", "unstaged") + " · " +
      format_count(static_cast<double>(groups.untracked.size()), "untracked", "untracked") +
      (groups.conflicts.empty() ? "" : " · " + format_count(static_cast<double>(groups.conflicts.size()), "conflict"));
    Json::Array rows;
    rows.push_back(Json::object({{"text", Json::string("Branch   " + branch_text)}}));
    rows.push_back(Json::object({{"text", Json::string("Changes  " + changes)}}));
    const Json* entries = get(status, "entries");
    const std::size_t total_entries = entries != nullptr && entries->is_array() ? entries->as_array().size() : 0;
    if (total_entries == 0) {
      rows.push_back(blank_row());
      rows.push_back(Json::object({{"text", Json::string("Working tree clean.")}, {"tone", Json::string("dim")}, {"selectable", Json::boolean(false)}}));
      return Json::array(std::move(rows));
    }
    struct Section { const char* title; const std::vector<const Json*>* list; const char* tone; };
    const Section sections[] = {{"Conflicts", &groups.conflicts, "error"}, {"Staged", &groups.staged, "success"}, {"Unstaged", &groups.unstaged, "warning"}, {"Untracked", &groups.untracked, "dim"}};
    std::size_t shown = 0;
    for (const Section& section : sections) {
      if (section.list->empty()) continue;
      rows.push_back(blank_row());
      rows.push_back(section_row(std::string(section.title) + " · " + number_text(static_cast<double>(section.list->size()))));
      for (const Json* entry : *section.list) {
        if (shown >= GIT_MAX_ENTRIES) continue;
        ++shown;
        rows.push_back(row(entry_text(*entry), section.tone, false));
      }
    }
    const std::size_t total = groups.conflicts.size() + groups.staged.size() + groups.unstaged.size() + groups.untracked.size();
    const std::size_t omitted = total - shown;
    if (omitted > 0) rows.push_back(row("… " + format_count(static_cast<double>(omitted), "entry", "entries") + " omitted (panel cap)", "dim", false));
    return Json::array(std::move(rows));
  } catch (const std::runtime_error& error) {
    const std::string message(error.what());
    if (message.starts_with("__ERR__")) return cppan::unexpected(cppan::PortError{"TypeError", message.substr(7)});
    throw;
  }
}
[[nodiscard]] cppan::Result<cppan::Json> patchTone(std::string_view line) {
  if (line.starts_with("@@")) return Json::string("accent");
  if (line.starts_with("+++") || line.starts_with("---")) return Json::string("dim");
  if (line.starts_with("+")) return Json::string("success");
  if (line.starts_with("-")) return Json::string("error");
  if (line.starts_with("diff --git") || line.starts_with("index ")) return Json::string("dim");
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> parseGitLog(std::string_view stdout) {
  Json::Array commits;
  std::size_t start = 0;
  while (start <= stdout.size()) {
    const std::size_t newline = stdout.find('\n', start);
    const std::string_view line = newline == std::string_view::npos ? stdout.substr(start) : stdout.substr(start, newline - start);
    if (!trim_ws(line).empty()) {
      std::vector<std::string> parts;
      std::size_t p = 0;
      while (p <= line.size()) {
        const std::size_t tab = line.find('\t', p);
        if (tab == std::string_view::npos) { parts.emplace_back(line.substr(p)); break; }
        parts.emplace_back(line.substr(p, tab - p));
        p = tab + 1;
      }
      std::string hash = parts.empty() ? "" : parts[0];
      std::string date = parts.size() > 1 ? parts[1] : "";
      std::string subject;
      for (std::size_t i = 2; i < parts.size(); ++i) { if (i > 2) subject.push_back('\t'); subject += parts[i]; }
      commits.push_back(Json::object({{"hash", Json::string(hash)}, {"date", Json::string(date)}, {"subject", Json::string(subject)}}));
    }
    if (newline == std::string_view::npos) break;
    start = newline + 1;
  }
  return Json::array(std::move(commits));
}
[[nodiscard]] cppan::Result<cppan::Json> createGitRunner() { return opaque_function(); }
void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } }
}
[[nodiscard]] const cppan::Json* parseGitRequestFast(std::string_view rawInput) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; const std::uint64_t hash = std::hash<std::string_view>{}(rawInput); if (valid && cached == hash) return &storage; auto built = parseGitRequest(rawInput); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* parseGitStatusFast(std::string_view stdout) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; const std::uint64_t hash = std::hash<std::string_view>{}(stdout); if (valid && cached == hash) return &storage; auto built = parseGitStatus(stdout); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* gitStatusGroupsFast(const cppan::Json& status) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t hash = 1469598103934665603ULL; hash_json_value(status, hash); if (valid && cached == hash) return &storage; auto built = gitStatusGroups(status); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return &storage; }
[[nodiscard]] std::string_view branchSummaryFast(const cppan::Json& status) { static thread_local std::string storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t hash = 1469598103934665603ULL; hash_json_value(status, hash); if (valid && cached == hash) return storage; auto built = branchSummary(status); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return storage; }
[[nodiscard]] const cppan::Json* statusRowsFast(const cppan::Json& status) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t hash = 1469598103934665603ULL; hash_json_value(status, hash); if (valid && cached == hash) return &storage; auto built = statusRows(status); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* patchToneFast(std::string_view line) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; const std::uint64_t hash = std::hash<std::string_view>{}(line); if (valid && cached == hash) return &storage; auto built = patchTone(line); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* parseGitLogFast(std::string_view stdout) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; const std::uint64_t hash = std::hash<std::string_view>{}(stdout); if (valid && cached == hash) return &storage; auto built = parseGitLog(stdout); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* createGitRunnerFast() { static const cppan::Json value = []() { const cppan::Result<cppan::Json> built = createGitRunner(); return built.has_value() ? *built : cppan::Json::object(); }(); return &value; }
}  // namespace git
