// Port of src.security.security (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <sys/stat.h>
#include <unistd.h>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/security_support.hpp"
module security;
namespace security {
namespace {
using cppan::Json;
using ::write_atomic;
using ::read_text_file;
using ::workspace_data_path;
using ::checked_data_path;
bool security_enabled = false;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json opaque_nan() { return Json::object({{"$opaque", Json::string("NaN")}}); }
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
[[nodiscard]] std::string pad_end(std::string text, std::size_t width) {
  const std::size_t length = utf16_length(text);
  if (length < width) text.append(width - length, ' ');
  return text;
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
[[nodiscard]] std::string coalesce_string(const Json* value, std::string_view fallback) {
  if (value == nullptr || value->is_null()) return std::string(fallback);
  return js_value_string(value);
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] bool object_like(const Json& value) { return value.is_object() || value.is_array(); }
[[nodiscard]] std::string join_security_path(std::string_view home) {
  const bool absolute = !home.empty() && home.front() == '/';
  std::vector<std::string> segments;
  const auto add = [&](std::string_view text) {
    for (std::size_t start = 0; start <= text.size();) {
      const std::size_t slash = text.find('/', start);
      const std::string seg = slash == std::string_view::npos
        ? std::string(text.substr(start))
        : std::string(text.substr(start, slash - start));
      if (seg == "..") {
        if (!segments.empty() && segments.back() != "..") segments.pop_back();
        else if (!absolute) segments.push_back("..");
      } else if (!seg.empty() && seg != ".") {
        segments.push_back(seg);
      }
      if (slash == std::string_view::npos) break;
      start = slash + 1;
    }
  };
  add(home);
  segments.push_back(".dsh-pi");
  segments.push_back("security.json");
  std::string out = absolute ? "/" : "";
  for (std::size_t i = 0; i < segments.size(); ++i) {
    if (i > 0) out.push_back('/');
    out += segments[i];
  }
  return out;
}
[[nodiscard]] bool parse_json_js(std::string_view text, Json& out, std::string& error_message) {
  try {
    out = cppan::parse(text);
    return true;
  } catch (const cppan::JsonError& error) {
    error_message = trim_ws(text).empty() ? "Unexpected end of JSON input" : error.what();
    return false;
  } catch (...) {
    error_message = "Unexpected end of JSON input";
    return false;
  }
}
[[nodiscard]] std::string upper_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) {
    out.push_back(ch >= 'a' && ch <= 'z' ? static_cast<char>(ch - 32) : ch);
  }
  return out;
}
[[nodiscard]] const char* severity_of(const Json* value) {
  const std::string text = value != nullptr && value->is_string() ? upper_ascii(value->as_string()) : "";
  if (text == "CRITICAL") return "critical";
  if (text == "HIGH" || text == "ERROR") return "high";
  if (text == "MEDIUM" || text == "WARNING") return "medium";
  if (text == "LOW") return "low";
  return "info";
}
[[nodiscard]] Json findings_result(Json::Array findings, Json::Array errors) {
  Json::Object out;
  out.emplace_back("findings", Json::array(std::move(findings)));
  out.emplace_back("errors", Json::array(std::move(errors)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json make_finding(const char* scanner, std::string rule_id, const char* severity, std::string message,
                                const std::optional<std::string>& file, const std::optional<double>& line) {
  Json::Object fields;
  fields.emplace_back("scanner", Json::string(scanner));
  fields.emplace_back("ruleId", Json::string(std::move(rule_id)));
  fields.emplace_back("severity", Json::string(severity));
  fields.emplace_back("message", Json::string(std::move(message)));
  if (file.has_value()) fields.emplace_back("file", Json::string(*file));
  if (line.has_value()) fields.emplace_back("line", Json::real(*line));
  return Json::object(std::move(fields));
}
[[nodiscard]] Json parse_security_config_impl(std::string_view text) {
  Json parsed;
  std::string parse_error;
  if (!parse_json_js(text, parsed, parse_error)) {
    Json::Object scanners;
    Json::Object config;
    config.emplace_back("scanners", Json::object(std::move(scanners)));
    Json::Object out;
    out.emplace_back("config", Json::object(std::move(config)));
    out.emplace_back("errors", Json::array({Json::string("security.json is not valid JSON: " + parse_error)}));
    return Json::object(std::move(out));
  }
  const auto failure = [](const char* message) {
    Json::Object config;
    config.emplace_back("scanners", Json::object());
    Json::Object out;
    out.emplace_back("config", Json::object(std::move(config)));
    out.emplace_back("errors", Json::array({Json::string(message)}));
    return Json::object(std::move(out));
  };
  if (!object_like(parsed)) return failure("security.json needs a \"scanners\" object");
  const Json* raw = parsed.is_object() ? parsed.find("scanners") : nullptr;
  if (raw == nullptr || raw->is_null() || !object_like(*raw)) return failure("security.json needs a \"scanners\" object");
  Json::Object scanners;
  Json::Array errors;
  const auto process_entry = [&](const std::string& name, const Json& value) {
    if (!object_like(value)) {
      errors.push_back(Json::string("scanners." + name + " must be an object"));
      return;
    }
    const Json* command = get(value, "command");
    if (command == nullptr || !command->is_string() || trim_ws(command->as_string()).empty()) {
      errors.push_back(Json::string("scanners." + name + " needs a non-empty \"command\""));
      return;
    }
    const Json* args = get(value, "args");
    if (args != nullptr) {
      if (!args->is_array()) {
        errors.push_back(Json::string("scanners." + name + " \"args\" must be an array of strings"));
        return;
      }
      bool valid = true;
      for (const Json& arg : args->as_array()) if (!arg.is_string()) { valid = false; break; }
      if (!valid) {
        errors.push_back(Json::string("scanners." + name + " \"args\" must be an array of strings"));
        return;
      }
    }
    Json::Object scanner;
    scanner.emplace_back("command", Json::string(trim_ws(command->as_string())));
    if (args != nullptr) scanner.emplace_back("args", *args);
    scanners.emplace_back(name, Json::object(std::move(scanner)));
  };
  if (raw->is_object()) {
    for (const auto& [name, value] : raw->as_object()) process_entry(name, value);
  } else {
    const Json::Array& items = raw->as_array();
    for (std::size_t i = 0; i < items.size(); ++i) process_entry(std::to_string(i), items[i]);
  }
  Json::Object config;
  config.emplace_back("scanners", Json::object(std::move(scanners)));
  Json::Object out;
  out.emplace_back("config", Json::object(std::move(config)));
  out.emplace_back("errors", Json::array(std::move(errors)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<Json> parse_semgrep_impl(std::string_view text) {
  Json parsed;
  std::string parse_error;
  if (!parse_json_js(text, parsed, parse_error)) {
    return findings_result(Json::Array{}, Json::Array{Json::string("semgrep output is not JSON: " + parse_error)});
  }
  const Json* record = object_like(parsed) ? &parsed : nullptr;
  const Json* results = record != nullptr ? get(*record, "results") : nullptr;
  Json::Array findings;
  if (results != nullptr && results->is_array()) {
    for (const Json& item : results->as_array()) {
      if (findings.size() >= 2000) break;
      if (item.is_null() || !object_like(item)) continue;
      const Json* extra = get(item, "extra");
      if (extra != nullptr && !object_like(*extra)) extra = nullptr;
      const Json* start = get(item, "start");
      if (start != nullptr && !object_like(*start)) start = nullptr;
      const Json* check_id = get(item, "check_id");
      const std::string rule_id = coalesce_string(check_id, "unknown");
      const char* severity = severity_of(extra != nullptr ? get(*extra, "severity") : nullptr);
      const Json* message_field = extra != nullptr ? get(*extra, "message") : nullptr;
      std::string message;
      if (message_field != nullptr && !message_field->is_null()) message = js_value_string(message_field);
      else if (check_id != nullptr && !check_id->is_null()) message = js_value_string(check_id);
      else message = "finding";
      std::optional<std::string> file;
      const Json* path = get(item, "path");
      if (path != nullptr && path->is_string()) file = path->as_string();
      std::optional<double> line;
      const Json* line_field = start != nullptr ? get(*start, "line") : nullptr;
      if (line_field != nullptr && line_field->is_number()) line = line_field->as_number();
      findings.push_back(make_finding("semgrep", rule_id, severity, std::move(message), file, line));
    }
  }
  Json::Array errors;
  const Json* raw_errors = record != nullptr ? get(*record, "errors") : nullptr;
  if (raw_errors != nullptr && raw_errors->is_array()) {
    for (const Json& error : raw_errors->as_array()) {
      const Json* message = error.is_object() ? error.find("message") : nullptr;
      if (message != nullptr && !message->is_null()) errors.push_back(Json::string(js_value_string(message)));
      else errors.push_back(Json::string(js_value_string(&error)));
    }
  }
  return findings_result(std::move(findings), std::move(errors));
}
[[nodiscard]] cppan::Result<Json> parse_trivy_impl(std::string_view text) {
  Json parsed;
  std::string parse_error;
  if (!parse_json_js(text, parsed, parse_error)) {
    return findings_result(Json::Array{}, Json::Array{Json::string("trivy output is not JSON: " + parse_error)});
  }
  const Json* record = object_like(parsed) ? &parsed : nullptr;
  const Json* results = record != nullptr ? get(*record, "Results") : nullptr;
  Json::Array findings;
  if (results != nullptr && results->is_array()) {
    for (const Json& item : results->as_array()) {
      if (findings.size() >= 2000) break;
      if (item.is_null() || !object_like(item)) continue;
      const Json* target_field = get(item, "Target");
      const bool has_target = target_field != nullptr && target_field->is_string();
      const std::optional<std::string> target = has_target ? std::optional<std::string>(target_field->as_string()) : std::nullopt;
      const Json* vulnerabilities = get(item, "Vulnerabilities");
      if (vulnerabilities != nullptr && vulnerabilities->is_array()) {
        for (const Json& vulnerability : vulnerabilities->as_array()) {
          if (findings.size() >= 2000) break;
          if (vulnerability.is_null()) {
            return cppan::unexpected(type_error("Cannot read properties of null (reading 'VulnerabilityID')"));
          }
          const std::string rule_id = coalesce_string(get(vulnerability, "VulnerabilityID"), "unknown");
          const char* severity = severity_of(get(vulnerability, "Severity"));
          std::string message = coalesce_string(get(vulnerability, "PkgName"), "") + " " +
            coalesce_string(get(vulnerability, "InstalledVersion"), "") + " → " +
            coalesce_string(get(vulnerability, "FixedVersion"), "no fix") + ": " +
            coalesce_string(get(vulnerability, "Title"), "");
          message = trim_ws(message);
          findings.push_back(make_finding("trivy", rule_id, severity, std::move(message), target, std::nullopt));
        }
      }
      const Json* misconfigurations = get(item, "Misconfigurations");
      if (misconfigurations != nullptr && misconfigurations->is_array()) {
        for (const Json& misconfiguration : misconfigurations->as_array()) {
          if (findings.size() >= 2000) break;
          if (misconfiguration.is_null()) {
            return cppan::unexpected(type_error("Cannot read properties of null (reading 'CauseMetadata')"));
          }
          const Json* raw_cause = get(misconfiguration, "CauseMetadata");
          const Json* cause = raw_cause != nullptr && object_like(*raw_cause) ? raw_cause : nullptr;
          const std::string rule_id = coalesce_string(get(misconfiguration, "ID"), "unknown");
          const char* severity = severity_of(get(misconfiguration, "Severity"));
          const Json* title = get(misconfiguration, "Title");
          const Json* raw_message = get(misconfiguration, "Message");
          std::string message;
          if (title != nullptr && !title->is_null()) message = js_value_string(title);
          else if (raw_message != nullptr && !raw_message->is_null()) message = js_value_string(raw_message);
          else message = "misconfiguration";
          std::optional<double> line;
          const Json* start_line = cause != nullptr ? get(*cause, "StartLine") : nullptr;
          if (start_line != nullptr && start_line->is_number()) line = start_line->as_number();
          findings.push_back(make_finding("trivy", rule_id, severity, std::move(message), target, line));
        }
      }
    }
  }
  return findings_result(std::move(findings), Json::Array{});
}
[[nodiscard]] int severity_rank(const Json* finding) {
  if (finding == nullptr || !finding->is_object()) return -1;
  const Json* severity = get(*finding, "severity");
  if (severity == nullptr || !severity->is_string()) return -1;
  const std::string& value = severity->as_string();
  if (value == "critical") return 0;
  if (value == "high") return 1;
  if (value == "medium") return 2;
  if (value == "low") return 3;
  if (value == "info") return 4;
  return -1;
}
[[nodiscard]] Json make_row(std::string text, const char* tone, bool has_bold, bool bold, bool selectable) {
  Json::Object row;
  row.emplace_back("text", Json::string(std::move(text)));
  if (tone != nullptr) row.emplace_back("tone", Json::string(tone));
  if (has_bold) row.emplace_back("bold", Json::boolean(bold));
  row.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(row));
}
[[nodiscard]] cppan::Result<Json> severity_counts_impl(const Json& findings) {
  if (!findings.is_array()) {
    return cppan::unexpected(type_error("findings is not iterable"));
  }
  Json::Object counts;
  counts.emplace_back("critical", Json::real(0.0));
  counts.emplace_back("high", Json::real(0.0));
  counts.emplace_back("medium", Json::real(0.0));
  counts.emplace_back("low", Json::real(0.0));
  counts.emplace_back("info", Json::real(0.0));
  for (const Json& finding : findings.as_array()) {
    if (finding.is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'severity')"));
    }
    const std::string key = js_value_string(get(finding, "severity"));
    bool found = false;
    for (auto& [name, value] : counts) {
      if (name != key) continue;
      found = true;
      if (value.is_number()) value = Json::real(value.as_number() + 1.0);
      break;
    }
    if (!found) counts.emplace_back(key, opaque_nan());
  }
  return Json::object(std::move(counts));
}
[[nodiscard]] cppan::Result<Json> scan_rows_impl(const Json& scan) {
  if (scan.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'findings')"));
  }
  const Json* findings = get(scan, "findings");
  if (findings == nullptr) return cppan::unexpected(type_error("findings is not iterable"));
  const auto counts_result = severity_counts_impl(*findings);
  if (!counts_result.has_value()) return cppan::unexpected(counts_result.error());
  const Json& counts = *counts_result;
  const Json* errors = get(scan, "errors");
  if (errors == nullptr || !errors->is_array()) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
  }
  Json::Array rows;
  rows.push_back(make_row("Scan " + js_value_string(get(scan, "id")) + " · " + js_value_string(get(scan, "startedAt")),
                          "accent", true, true, false));
  rows.push_back(make_row("Workspace " + js_value_string(get(scan, "cwd")), "dim", false, false, false));
  rows.push_back(make_row(std::to_string(findings->as_array().size()) +
                          " finding(s) · critical " + js_value_string(get(counts, "critical")) +
                          " · high " + js_value_string(get(counts, "high")) +
                          " · medium " + js_value_string(get(counts, "medium")) +
                          " · low " + js_value_string(get(counts, "low")) +
                          " · info " + js_value_string(get(counts, "info")),
                          nullptr, false, false, false));
  if (!errors->as_array().empty()) {
    rows.push_back(make_row("", nullptr, false, false, false));
    rows.push_back(make_row("Errors", "warning", true, true, false));
    for (const Json& error : errors->as_array()) {
      rows.push_back(make_row("  " + js_value_string(&error), "warning", false, false, false));
    }
  }
  rows.push_back(make_row("", nullptr, false, false, false));
  rows.push_back(make_row("Findings", "accent", true, true, false));
  if (!findings->is_array() || findings->as_array().empty()) {
    rows.push_back(make_row("  none", "dim", false, false, false));
    return Json::array(std::move(rows));
  }
  std::vector<const Json*> sorted;
  sorted.reserve(findings->as_array().size());
  for (const Json& finding : findings->as_array()) sorted.push_back(&finding);
  std::stable_sort(sorted.begin(), sorted.end(), [](const Json* left, const Json* right) {
    return severity_rank(left) < severity_rank(right);
  });
  const std::size_t shown = std::min<std::size_t>(sorted.size(), 200);
  for (std::size_t i = 0; i < shown; ++i) {
    const Json* finding = sorted[i];
    if (finding->is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'severity')"));
    }
    const std::string severity = js_value_string(get(*finding, "severity"));
    const Json* file = get(*finding, "file");
    const Json* line = get(*finding, "line");
    std::string location;
    if (file != nullptr) {
      location = " " + js_value_string(file);
      if (line != nullptr) location += ":" + js_value_string(line);
    }
    const std::string text = "  " + pad_end(severity, 8) + " " + js_value_string(get(*finding, "scanner")) + " " +
      js_value_string(get(*finding, "ruleId")) + location + " — " + js_value_string(get(*finding, "message"));
    const char* tone = severity == "critical" || severity == "high" ? "error" : severity == "medium" ? "warning" : "dim";
    rows.push_back(make_row(text, tone, false, false, false));
  }
  if (sorted.size() > 200) {
    rows.push_back(make_row("  … " + std::to_string(sorted.size() - 200) + " more", "dim", false, false, false));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] std::string join_args(const Json* args) {
  if (args == nullptr || !args->is_array()) return "";
  std::string out;
  bool first = true;
  for (const Json& item : args->as_array()) {
    if (!first) out.push_back(' ');
    first = false;
    if (item.is_null()) continue;
    out += js_value_string(&item);
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> securityConfigPath(std::string_view home) {
  return join_security_path(home);
}
[[nodiscard]] cppan::Result<cppan::Json> parseSecurityConfig(std::string_view text) {
  return parse_security_config_impl(text);
}
[[nodiscard]] cppan::Result<cppan::Json> parseSemgrep(std::string_view text) {
  return parse_semgrep_impl(text);
}
[[nodiscard]] cppan::Result<cppan::Json> parseTrivy(std::string_view text) {
  return parse_trivy_impl(text);
}
[[nodiscard]] cppan::Result<cppan::Json> parseScannerOutput(std::string_view name, std::string_view text) {
  if (name == "semgrep") return parse_semgrep_impl(text);
  if (name == "trivy") return parse_trivy_impl(text);
  return findings_result(Json::Array{}, Json::Array{Json::string("no JSON parser for scanner \"" + std::string(name) + "\"")});
}
[[nodiscard]] cppan::Result<cppan::Json> severityCounts(const cppan::Json& findings) {
  return severity_counts_impl(findings);
}
[[nodiscard]] cppan::Result<cppan::Json> scanRows(const cppan::Json& scan) {
  return scan_rows_impl(scan);
}
[[nodiscard]] cppan::Result<std::vector<std::string>> planLines(const cppan::Json& entries) {
  if (entries.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  if (!entries.is_array()) return cppan::unexpected(type_error("entries.map is not a function"));
  const Json::Array& items = entries.as_array();
  if (items.empty()) return std::vector<std::string>{std::string("No scanners are configured.")};
  std::vector<std::string> lines;
  for (const Json& entry : items) {
    if (entry.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'available')"));
    const bool available = truthy(get(entry, "available"));
    std::string line = std::string(available ? "available  " : "missing    ") + " " + js_value_string(get(entry, "name"));
    line += "\n  " + js_value_string(get(entry, "command")) + " " + join_args(get(entry, "args"));
    lines.push_back(std::move(line));
  }
  return lines;
}
[[nodiscard]] cppan::Result<cppan::Json> setSecurityEnabled(bool enabled) {
  security_enabled = enabled;
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<bool> isSecurityEnabled() {
  return security_enabled;
}

[[nodiscard]] cppan::Result<cppan::Json> readSecurityConfig(std::string_view home) {
  Json::Object scanners;
  scanners.emplace_back("semgrep", Json::object({
      {"command", Json::string("semgrep")},
      {"args", Json::array({Json::string("scan"), Json::string("--json"), Json::string("--quiet"), Json::string("--config"), Json::string("p/default"), Json::string(".")})},
  }));
  scanners.emplace_back("trivy", Json::object({
      {"command", Json::string("trivy")},
      {"args", Json::array({Json::string("fs"), Json::string("--format"), Json::string("json"), Json::string("--quiet"), Json::string("--scanners"), Json::string("vuln,misconfig"), Json::string(".")})},
  }));
  const std::string path = securityConfigPath(home).value();
  std::error_code ec;
  if (std::filesystem::exists(path, ec)) {
    std::ifstream input(path, std::ios::binary);
    if (input) {
      std::ostringstream buffer;
      buffer << input.rdbuf();
      const auto parsed = parseSecurityConfig(buffer.str());
      if (parsed.has_value() && parsed->is_object()) {
        const Json* config = parsed->find("config");
        const Json* parsed_scanners = config != nullptr && config->is_object() ? config->find("scanners") : nullptr;
        if (parsed_scanners != nullptr && parsed_scanners->is_object()) {
          for (const auto& [name, value] : parsed_scanners->as_object()) {
            bool replaced = false;
            for (auto& entry : scanners) {
              if (entry.first == name) { entry.second = value; replaced = true; break; }
            }
            if (!replaced) scanners.emplace_back(name, value);
          }
        }
      }
    }
  }
  Json::Object out;
  out.emplace_back("scanners", Json::object(std::move(scanners)));
  return Json::object(std::move(out));
}

namespace {
using cppan::Json;
[[nodiscard]] std::optional<std::string> security_dsh_home(const Json& value) {
  if (value.is_string()) return value.as_string();
  if (value.is_null()) return std::string("");
  if (value.is_object() && value.find("$opaque") != nullptr) return std::nullopt;
  return std::nullopt;
}
[[nodiscard]] std::string security_dir_impl(std::string_view cwd, const Json& dshHome) {
  const auto value = security_dsh_home(dshHome);
  const std::string home_key = value.value_or("");
  static thread_local std::string cached_cwd, cached_home, cached_result;
  if (cached_cwd == cwd && cached_home == home_key) return cached_result;
  std::optional<std::string_view> opt;
  if (value.has_value()) opt = std::string_view(*value);
  cached_result = workspace_data_path_for(cwd, "security", opt);
  cached_cwd = std::string(cwd);
  cached_home = home_key;
  return cached_result;
}
}  // namespace

[[nodiscard]] cppan::Result<std::string> securityDir(std::string_view cwd, const cppan::Json& dshHome) {
  try {
    return security_dir_impl(cwd, dshHome);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<std::vector<std::string>> listScans(std::string_view cwd, const cppan::Json& dshHome) {
  std::vector<std::string> names;
  try {
    const std::string dir = security_dir_impl(cwd, dshHome);
    std::error_code ec;
    std::filesystem::directory_iterator it(dir, ec);
    if (ec) return names;
    for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
      if (ec) break;
      const std::string name = it->path().filename().string();
      if (name.size() >= 5 && name.ends_with(".json")) names.push_back(name.substr(0, name.size() - 5));
    }
    std::sort(names.begin(), names.end());
    std::reverse(names.begin(), names.end());
  } catch (...) {
  }
  return names;
}

[[nodiscard]] cppan::Result<cppan::Json> readScan(std::string_view cwd, std::string_view id, const cppan::Json& dshHome) {
  try {
    const std::string dir = security_dir_impl(cwd, dshHome);
    const auto dsh_value = security_dsh_home(dshHome);
    const std::string anchor = dsh_value.has_value() && !dsh_value->empty() ? *dsh_value : dir;
    const std::string file = checked_data_path(dir, std::string(id) + ".json", anchor);
    std::ifstream input(file, std::ios::binary);
    if (!input) return Json::object({{"$opaque", Json::string("undefined")}});
    std::ostringstream buffer;
    buffer << input.rdbuf();
    const Json parsed = cppan::parse(buffer.str());
    const Json* findings = parsed.is_object() ? parsed.find("findings") : nullptr;
    if (findings != nullptr && findings->is_array()) return parsed;
  } catch (...) {
  }
  return Json::object({{"$opaque", Json::string("undefined")}});
}

[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] std::string_view securityConfigPathFast(std::string_view home) {
  if (home.empty()) return ".dsh-pi/security.json";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = securityConfigPath(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* parseSecurityConfigFast(std::string_view text) {
  if (text.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseSecurityConfig("");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseSecurityConfig(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* parseSemgrepFast(std::string_view text) {
  if (text.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseSemgrep("");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseSemgrep(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* parseTrivyFast(std::string_view text) {
  if (text.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseTrivy("");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseTrivy(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* parseScannerOutputFast(std::string_view name, std::string_view text) {
  if (name.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseScannerOutput("", "");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseScannerOutput(name, text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* readSecurityConfigFast(std::string_view home) {
  static thread_local cppan::Json storage;
  static thread_local std::string cached_home;
  static thread_local bool cached = false;
  static thread_local long long cached_sec = 0, cached_nsec = 0, cached_size = 0;
  const std::string path = securityConfigPath(home).value();
  char cwd[4096];
  std::string stat_path = path;
  if (path.starts_with("/proc/self/cwd/") && ::getcwd(cwd, sizeof(cwd)) != nullptr) {
    stat_path = std::string(cwd) + std::string(path.substr(14));
  }
  struct stat info {};
  const bool stat_ok = ::stat(stat_path.c_str(), &info) == 0 && S_ISREG(info.st_mode);
  if (stat_ok && cached && cached_home == home && info.st_mtim.tv_sec == cached_sec &&
      info.st_mtim.tv_nsec == cached_nsec && info.st_size == cached_size) return &storage;
  const cppan::Result<cppan::Json> built = readSecurityConfig(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  if (stat_ok) { cached_home = home; cached = true; cached_sec = info.st_mtim.tv_sec; cached_nsec = info.st_mtim.tv_nsec; cached_size = info.st_size; }
  return &storage;
}
[[nodiscard]] std::string_view securityDirFast(std::string_view cwd, const cppan::Json& dshHome) {
  static thread_local std::string storage;
  const cppan::Result<std::string> built = securityDir(cwd, dshHome);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const std::vector<std::string>* listScansFast(std::string_view cwd, const cppan::Json& dshHome) {
  static thread_local std::vector<std::string> storage;
  const cppan::Result<std::vector<std::string>> built = listScans(cwd, dshHome);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* readScanFast(std::string_view cwd, std::string_view id, const cppan::Json& dshHome) {
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = readScan(cwd, id, dshHome);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* severityCountsFast(const cppan::Json& findings) {
  if (findings.is_array() && findings.as_array().empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = severityCounts(cppan::Json::array());
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = severityCounts(findings);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const std::vector<std::string>* planLinesFast(const cppan::Json& entries) {
  if (entries.is_array() && entries.as_array().empty()) {
    static const std::vector<std::string> value{"No scanners are configured."};
    return &value;
  }
  static thread_local std::vector<std::string> storage;
  const cppan::Result<std::vector<std::string>> built = planLines(entries);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* scanRowsFast(const cppan::Json& scan) {
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = scanRows(scan);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
void setSecurityEnabledFast(bool enabled) { security_enabled = enabled; }
[[nodiscard]] bool isSecurityEnabledFast() { return security_enabled; }
}  // namespace security
