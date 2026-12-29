// Port of src.terminal.core.clipboard (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module clipboard;
namespace clipboard {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first)
                   : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
void append_utf8(std::string& out, std::uint32_t cp) {
  if (cp <= 0x7F) out.push_back(static_cast<char>(cp));
  else if (cp <= 0x7FF) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp <= 0xFFFF) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
}
[[nodiscard]] std::size_t skip_ws(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  return index;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const std::size_t start = skip_ws(text, 0);
  std::size_t cursor = start;
  std::size_t end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string prefix_utf16(std::string_view text, std::size_t limit) {
  std::size_t cursor = 0;
  std::size_t consumed = 0;
  std::size_t end_byte = 0;
  while (cursor < text.size()) {
    const std::size_t begin = cursor;
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    const std::size_t width = !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    if (!cp.has_value()) next = begin + 1;
    if (consumed + width > limit) break;
    consumed += width;
    cursor = next;
    end_byte = cursor;
  }
  return std::string(text.substr(0, end_byte));
}
[[nodiscard]] std::string lower_utf8(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.append(text, begin, index - begin); continue; }
    std::uint32_t lowered = *cp;
    if (lowered >= 'A' && lowered <= 'Z') lowered += 32;
    else if ((lowered >= 0x00C0 && lowered <= 0x00D6) || (lowered >= 0x00D8 && lowered <= 0x00DE)) lowered += 32;
    else if (lowered >= 0x0100 && lowered <= 0x017E && (lowered % 2) == 0) lowered += 1;
    else if (lowered == 0x0178) lowered = 0x00FF;
    append_utf8(out, lowered);
  }
  return out;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (!first) out.push_back(',');
      first = false;
      if (item.is_null()) continue;
      out += js_value_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] double to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string trimmed = trim_ws(value->as_string());
    if (trimmed.empty()) return 0.0;
    if (trimmed == "Infinity" || trimmed == "+Infinity") return std::numeric_limits<double>::infinity();
    if (trimmed == "-Infinity") return -std::numeric_limits<double>::infinity();
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (end == trimmed.c_str() || *end != '\0') return std::numeric_limits<double>::quiet_NaN();
    return parsed;
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] std::string base64_encode(std::string_view bytes) {
  static constexpr char table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  for (std::size_t i = 0; i < bytes.size(); i += 3) {
    const std::size_t remaining = bytes.size() - i;
    const unsigned char b0 = static_cast<unsigned char>(bytes[i]);
    const unsigned char b1 = remaining > 1 ? static_cast<unsigned char>(bytes[i + 1]) : 0;
    const unsigned char b2 = remaining > 2 ? static_cast<unsigned char>(bytes[i + 2]) : 0;
    out.push_back(table[b0 >> 2]);
    out.push_back(table[((b0 & 0x03) << 4) | (b1 >> 4)]);
    out.push_back(remaining > 1 ? table[((b1 & 0x0F) << 2) | (b2 >> 6)] : '=');
    out.push_back(remaining > 2 ? table[b2 & 0x3F] : '=');
  }
  return out;
}
[[nodiscard]] std::string osc52(std::string_view text) {
  const std::string clipped = utf16_length(text) > 100000 ? prefix_utf16(text, 100000) : std::string(text);
  std::string out = "\x1b]52;c;";
  out += base64_encode(clipped);
  out.push_back('\x07');
  return out;
}
[[nodiscard]] std::string replace_all(std::string_view text, std::string_view from, std::string_view to) {
  std::string out;
  std::size_t start = 0;
  while (true) {
    const std::size_t found = text.find(from, start);
    if (found == std::string_view::npos) { out.append(text.substr(start)); break; }
    out.append(text.substr(start, found - start));
    out += to;
    start = found + from.size();
  }
  return out;
}
[[nodiscard]] std::string wrap_tmux(std::string_view sequence) {
  return "\x1bPtmux;" + replace_all(sequence, "\x1b", "\x1b\x1b") + "\x1b\\";
}
[[nodiscard]] std::string wrap_screen(std::string_view sequence) {
  std::string out;
  for (std::size_t i = 0; i < sequence.size(); i += 768) {
    out += "\x1bP";
    out += sequence.substr(i, std::min<std::size_t>(768, sequence.size() - i));
    out += "\x1b\\";
  }
  return out;
}
[[nodiscard]] bool herdr_marker(const Json& env) {
  const Json* herdr_env = get(env, "HERDR_ENV");
  if (herdr_env != nullptr && herdr_env->is_string() && herdr_env->as_string() == "1") return true;
  return truthy(get(env, "HERDR_PANE_ID")) || truthy(get(env, "HERDR_TAB_ID")) || truthy(get(env, "HERDR_WORKSPACE_ID"));
}
[[nodiscard]] bool orca_marker(const Json& env) {
  const Json* pane = get(env, "ORCA_PANE_KEY");
  const Json* worktree = get(env, "ORCA_WORKTREE_ID");
  if (pane == nullptr || pane->is_null() || worktree == nullptr || worktree->is_null()) return false;
  if (!pane->is_string() || !worktree->is_string()) return false;
  return !trim_ws(pane->as_string()).empty() && !trim_ws(worktree->as_string()).empty();
}
[[nodiscard]] std::vector<std::pair<std::string, std::string>> parse_blocks(std::string_view answer) {
  std::vector<std::pair<std::string, std::string>> blocks;
  std::string fence;
  std::string language;
  std::vector<std::string> body;
  const auto opening = [](std::string_view line) -> std::optional<std::pair<std::string, std::string>> {
    std::size_t pos = 0;
    int ws = 0;
    while (ws < 3 && pos < line.size()) {
      std::size_t next = pos;
      const auto cp = decode_utf8(line, next);
      if (!cp.has_value() || !is_ws(*cp)) break;
      pos = next;
      ++ws;
    }
    if (pos >= line.size() || (line[pos] != '`' && line[pos] != '~')) return std::nullopt;
    const char fch = line[pos];
    const std::size_t run_start = pos;
    while (pos < line.size() && line[pos] == fch) ++pos;
    if (pos - run_start < 3) return std::nullopt;
    const std::string fence_text(line.substr(run_start, pos - run_start));
    const std::size_t rest_start = skip_ws(line, pos);
    return std::pair<std::string, std::string>{fence_text, std::string(line.substr(rest_start))};
  };
  const auto closing = [](std::string_view line) -> std::optional<std::string> {
    std::size_t pos = 0;
    int ws = 0;
    while (ws < 3 && pos < line.size()) {
      std::size_t next = pos;
      const auto cp = decode_utf8(line, next);
      if (!cp.has_value() || !is_ws(*cp)) break;
      pos = next;
      ++ws;
    }
    if (pos >= line.size() || (line[pos] != '`' && line[pos] != '~')) return std::nullopt;
    const char fch = line[pos];
    const std::size_t run_start = pos;
    while (pos < line.size() && line[pos] == fch) ++pos;
    if (pos - run_start < 3) return std::nullopt;
    if (skip_ws(line, pos) != line.size()) return std::nullopt;
    return std::string(line.substr(run_start, pos - run_start));
  };
  const auto language_of = [](std::string_view rest) {
    const std::string trimmed = trim_ws(rest);
    if (trimmed.empty()) return std::string();
    std::size_t cursor = 0;
    while (cursor < trimmed.size()) {
      std::size_t next = cursor;
      const auto cp = decode_utf8(trimmed, next);
      if (cp.has_value() && is_ws(*cp)) break;
      if (!cp.has_value()) { ++cursor; continue; }
      cursor = next;
    }
    return lower_utf8(std::string_view(trimmed).substr(0, cursor));
  };
  std::size_t start = 0;
  while (true) {
    const std::size_t newline = answer.find('\n', start);
    const std::string_view line = newline == std::string_view::npos
      ? answer.substr(start)
      : answer.substr(start, newline - start);
    if (fence.empty()) {
      const auto open = opening(line);
      if (open.has_value()) {
        fence = open->first;
        language = language_of(open->second);
        body.clear();
      }
    } else {
      const auto close = closing(line);
      if (close.has_value() && (*close)[0] == fence[0] && close->size() >= fence.size()) {
        std::string joined;
        for (std::size_t i = 0; i < body.size(); ++i) {
          if (i != 0) joined.push_back('\n');
          joined += body[i];
        }
        blocks.emplace_back(language, std::move(joined));
        fence.clear();
        language.clear();
        body.clear();
      } else {
        body.emplace_back(line);
      }
    }
    if (newline == std::string_view::npos) break;
    start = newline + 1;
  }
  return blocks;
}
[[nodiscard]] std::string normalize_language_impl(std::string_view value) {
  const std::string key = lower_utf8(trim_ws(value));
  if (key == "js") return "javascript";
  if (key == "ts") return "typescript";
  if (key == "py") return "python";
  if (key == "rb") return "ruby";
  if (key == "sh" || key == "bash" || key == "zsh") return "shell";
  if (key == "yml") return "yaml";
  if (key == "md") return "markdown";
  return key;
}
[[nodiscard]] Json block_json(const std::pair<std::string, std::string>& block) {
  Json::Object out;
  out.emplace_back("language", Json::string(block.first));
  out.emplace_back("body", Json::string(block.second));
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> osc52Sequence(std::string_view text) { return osc52(text); }
[[nodiscard]] cppan::Result<cppan::Json> classifyMultiplexer(const cppan::Json& env) {
  if (env.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'HERDR_ENV')"));
  }
  if (herdr_marker(env)) return Json::null();
  if (truthy(get(env, "TMUX"))) return Json::string("tmux");
  if (truthy(get(env, "STY"))) return Json::string("screen");
  if (truthy(get(env, "ZELLIJ"))) return Json::string("zellij");
  if (truthy(get(env, "CMUX_WORKSPACE_ID")) || truthy(get(env, "CMUX_SURFACE_ID")) ||
      truthy(get(env, "CMUX_REMOTE_TRANSPORT"))) return Json::null();
  const Json* wmux = get(env, "WMUX");
  if ((wmux != nullptr && wmux->is_string() && wmux->as_string() == "1") || truthy(get(env, "WMUX_SURFACE_ID"))) {
    return Json::null();
  }
  const Json* term = get(env, "TERM");
  std::string term_text;
  if (term != nullptr && !term->is_null()) {
    if (!term->is_string()) {
      return cppan::unexpected(type_error("t.TERM?.toLowerCase is not a function"));
    }
    term_text = lower_utf8(term->as_string());
  }
  if (term_text.starts_with("tmux")) return Json::string("tmux");
  if (term_text.starts_with("screen")) return Json::string("screen");
  if (orca_marker(env)) return Json::null();
  return Json::null();
}
[[nodiscard]] cppan::Result<std::string> clipboardSequences(std::string_view text, const cppan::Json& multiplexer) {
  const std::string plain = osc52(text);
  if (multiplexer.is_string() && multiplexer.as_string() == "tmux") return plain + wrap_tmux(plain);
  if (multiplexer.is_string() && multiplexer.as_string() == "screen") return wrap_screen(plain);
  return plain;
}
[[nodiscard]] cppan::Result<cppan::Json> clipboardFacts(std::string_view text) {
  double lines = 0.0;
  if (!text.empty()) {
    lines = 1.0;
    for (const char ch : text) if (ch == '\n') lines += 1.0;
  }
  Json::Object out;
  out.emplace_back("lines", Json::real(lines));
  out.emplace_back("bytes", Json::real(static_cast<double>(text.size())));
  out.emplace_back("truncated", Json::boolean(utf16_length(text) > 100000));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> assistantAnswerText(const cppan::Json& content) {
  if (content.is_string()) return std::string();
  if (content.is_null()) return cppan::unexpected(type_error("content is not iterable"));
  if (!content.is_array()) return cppan::unexpected(type_error("content is not iterable"));
  std::string out;
  for (const Json& block : content.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
    const Json* type = get(block, "type");
    if (type == nullptr || !type->is_string() || type->as_string() != "text") continue;
    const Json* text = get(block, "text");
    if (text == nullptr || text->is_null()) continue;
    out += js_value_string(text);
  }
  return out;
}
[[nodiscard]] cppan::Result<std::vector<std::string>> recordAssistantAnswer(const cppan::Json& history, std::string_view text,
                                                                             const cppan::Json& limit) {
  if (trim_ws(text).empty()) {
    if (history.is_null() || !history.is_array()) return cppan::unexpected(type_error("history is not iterable"));
    std::vector<std::string> copy;
    for (const Json& entry : history.as_array()) copy.push_back(js_value_string(&entry));
    return copy;
  }
  if (history.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'filter')"));
  if (!history.is_array()) return cppan::unexpected(type_error("history.filter is not a function"));
  const double max_limit = std::max(1.0, to_number(&limit));
  if (std::isnan(max_limit)) return std::vector<std::string>{};
  const double end = std::trunc(max_limit);
  if (end <= 0.0) return std::vector<std::string>{};
  std::vector<std::string> out;
  out.push_back(std::string(text));
  for (const Json& entry : history.as_array()) {
    if (entry.is_string() && entry.as_string() == text) continue;
    if (static_cast<double>(out.size()) >= end) break;
    out.push_back(js_value_string(&entry));
  }
  if (static_cast<double>(out.size()) > end) out.resize(static_cast<std::size_t>(end));
  return out;
}
[[nodiscard]] cppan::Result<cppan::Json> assistantAnswerAt(const cppan::Json& history, double position) {
  if (!std::isfinite(position) || std::trunc(position) != position || std::fabs(position) > 9007199254740991.0 ||
      position < 1.0) {
    return opaque_undefined();
  }
  const double index = position - 1.0;
  if (history.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading '" + js_number(index) + "')"));
  }
  if (!history.is_array()) return opaque_undefined();
  if (index >= static_cast<double>(history.as_array().size())) return opaque_undefined();
  return history.as_array()[static_cast<std::size_t>(index)];
}
[[nodiscard]] cppan::Result<cppan::Json> parseCodeBlocks(std::string_view answer) {
  Json::Array out;
  for (const auto& block : parse_blocks(answer)) out.push_back(block_json(block));
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<std::vector<std::string>> codeBlocks(std::string_view answer) {
  std::vector<std::string> out;
  for (const auto& block : parse_blocks(answer)) out.push_back(block.second);
  return out;
}
[[nodiscard]] cppan::Result<cppan::Json> lastCodeBlock(std::string_view answer) {
  const auto blocks = parse_blocks(answer);
  if (blocks.empty()) return opaque_undefined();
  return Json::string(blocks.back().second);
}
[[nodiscard]] cppan::Result<cppan::Json> selectCodeBlock(const cppan::Json& answers, std::string_view selector) {
  if (answers.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'flatMap')"));
  if (!answers.is_array()) return cppan::unexpected(type_error("answers.flatMap is not a function"));
  std::vector<std::pair<std::string, std::string>> blocks;
  for (const Json& answer : answers.as_array()) {
    if (!answer.is_string()) return cppan::unexpected(type_error("answers.flatMap is not a function"));
    const auto parsed = parse_blocks(answer.as_string());
    for (auto it = parsed.rbegin(); it != parsed.rend(); ++it) blocks.push_back(*it);
  }
  if (blocks.empty()) return opaque_undefined();
  const std::string trimmed = trim_ws(selector);
  if (trimmed.empty()) {
    Json::Object out;
    out.emplace_back("block", block_json(blocks[0]));
    out.emplace_back("label", Json::string("last"));
    return Json::object(std::move(out));
  }
  bool digits = true;
  for (const char ch : trimmed) if (ch < '0' || ch > '9') { digits = false; break; }
  if (digits) {
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (!std::isfinite(parsed) || std::trunc(parsed) != parsed || parsed < 1.0 || parsed > 9007199254740991.0) {
      return opaque_undefined();
    }
    const double index = parsed - 1.0;
    if (index >= static_cast<double>(blocks.size())) return opaque_undefined();
    Json::Object out;
    out.emplace_back("block", block_json(blocks[static_cast<std::size_t>(index)]));
    out.emplace_back("label", Json::string("#" + js_number(parsed)));
    return Json::object(std::move(out));
  }
  const std::string language = normalize_language_impl(trimmed);
  for (const auto& block : blocks) {
    if (normalize_language_impl(block.first) != language) continue;
    Json::Object out;
    out.emplace_back("block", block_json(block));
    out.emplace_back("label", Json::string(language));
    return Json::object(std::move(out));
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<std::vector<std::string>> codeLanguages(const cppan::Json& answers) {
  if (answers.is_null() || !answers.is_array()) return cppan::unexpected(type_error("answers is not iterable"));
  std::vector<std::string> seen;
  for (const Json& answer : answers.as_array()) {
    if (!answer.is_string()) return cppan::unexpected(type_error("answer.split is not a function"));
    for (const auto& block : parse_blocks(answer.as_string())) {
      const std::string language = normalize_language_impl(block.first);
      if (language.empty()) continue;
      if (std::find(seen.begin(), seen.end(), language) == seen.end()) seen.push_back(language);
    }
  }
  return seen;
}
[[nodiscard]] cppan::Result<std::string> codeExtension(std::string_view language) {
  const std::string key = normalize_language_impl(language);
  if (key == "javascript") return std::string("js");
  if (key == "typescript") return std::string("ts");
  if (key == "python") return std::string("py");
  if (key == "shell") return std::string("sh");
  if (key == "json") return std::string("json");
  if (key == "yaml") return std::string("yml");
  if (key == "markdown") return std::string("md");
  if (key == "rust") return std::string("rs");
  if (key == "go") return std::string("go");
  if (key == "java") return std::string("java");
  if (key == "kotlin") return std::string("kt");
  if (key == "ruby") return std::string("rb");
  if (key == "php") return std::string("php");
  if (key == "c") return std::string("c");
  if (key == "cpp") return std::string("cpp");
  if (key == "csharp") return std::string("cs");
  if (key == "html") return std::string("html");
  if (key == "css") return std::string("css");
  if (key == "scss") return std::string("scss");
  if (key == "sql") return std::string("sql");
  if (key == "swift") return std::string("swift");
  if (key == "scala") return std::string("scala");
  if (key == "lua") return std::string("lua");
  if (key == "r") return std::string("r");
  if (key == "dart") return std::string("dart");
  if (key == "elixir") return std::string("ex");
  if (key == "haskell") return std::string("hs");
  if (key == "tex") return std::string("tex");
  return std::string("txt");
}
[[nodiscard]] cppan::Result<std::string> normalizeLanguage(std::string_view value) {
  return normalize_language_impl(value);
}
[[nodiscard]] cppan::Result<bool> clipboardIsLocal(const cppan::Json& env) {
  if (env.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'SSH_CONNECTION')"));
  }
  const bool remote = truthy(get(env, "SSH_CONNECTION")) || truthy(get(env, "SSH_TTY")) || truthy(get(env, "SSH_CLIENT"));
  return !remote;
}
}  // namespace clipboard
