// Port of src.shared.config.config (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <algorithm>
#include <cstddef>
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
module config;
namespace config {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first) : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) {
    char buffer[64];
    const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value->as_number());
    return result.ec == std::errc() ? std::string(buffer, result.ptr) : "NaN";
  }
  if (value->is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value->as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value->as_array()[i];
      if (item.is_null()) continue;
      out += js_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
struct Primitive {
  bool is_string = false;
  std::string text;
  double number = std::numeric_limits<double>::quiet_NaN();
};
[[nodiscard]] Primitive to_primitive(const Json* value) {
  Primitive out;
  if (value == nullptr) return out;
  if (value->is_null()) { out.number = 0.0; return out; }
  if (value->is_bool()) { out.number = value->as_bool() ? 1.0 : 0.0; return out; }
  if (value->is_number()) { out.number = value->as_number(); return out; }
  if (value->is_string()) {
    out.is_string = true;
    out.text = value->as_string();
    return out;
  }
  out.is_string = true;
  out.text = value->is_array() ? js_string(value) : "[object Object]";
  return out;
}
[[nodiscard]] double string_to_number(const std::string& text) {
  std::size_t start = 0, end = text.size();
  auto ws = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f'; };
  while (start < end && ws(text[start])) ++start;
  while (end > start && ws(text[end - 1])) --end;
  const std::string trimmed = text.substr(start, end - start);
  if (trimmed.empty()) return 0.0;
  char* finish = nullptr;
  const double parsed = std::strtod(trimmed.c_str(), &finish);
  if (finish != nullptr && *finish == '\0') return parsed;
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] bool relational_gt(const Json* a, const Json* b) {
  const Primitive left = to_primitive(a);
  const Primitive right = to_primitive(b);
  if (left.is_string && right.is_string) return left.text > right.text;
  const double l = left.is_string ? string_to_number(left.text) : left.number;
  const double r = right.is_string ? string_to_number(right.text) : right.number;
  return l > r;
}
[[nodiscard]] bool relational_ge(const Json* a, const Json* b) {
  const Primitive left = to_primitive(a);
  const Primitive right = to_primitive(b);
  if (left.is_string && right.is_string) return left.text >= right.text;
  const double l = left.is_string ? string_to_number(left.text) : left.number;
  const double r = right.is_string ? string_to_number(right.text) : right.number;
  return l >= r;
}
[[nodiscard]] bool is_positive_integer(const Json* value) {
  if (value == nullptr || !value->is_number()) return false;
  const double number = value->as_number();
  return std::isfinite(number) && std::trunc(number) == number && number > 0.0;
}
[[nodiscard]] std::vector<std::string> entry_issues(const Json& group, const char* label) {
  std::vector<std::string> issues;
  auto record = [&](const std::string& name, const Json* value) {
    if (!is_positive_integer(value)) {
      issues.push_back(std::string("swarm.") + label + "." + name + " must be a positive integer");
    }
  };
  if (group.is_object()) {
    for (const auto& [key, value] : group.as_object()) record(key, &value);
  } else if (group.is_array()) {
    for (std::size_t i = 0; i < group.as_array().size(); ++i) {
      record(std::to_string(i), &group.as_array()[i]);
    }
  } else if (group.is_string()) {
    const std::string& text = group.as_string();
    std::size_t index = 0, position = 0;
    while (index < text.size()) {
      const auto cp = next_cp(text, index);
      if (!cp.has_value()) break;
      issues.push_back(std::string("swarm.") + label + "." + std::to_string(position) + " must be a positive integer");
      ++position;
    }
  }
  return issues;
}
[[nodiscard]] std::vector<std::string> collect_issues(const Json& config) {
  std::vector<std::string> issues;
  if (config.is_null()) throw type_error("Cannot read properties of null (reading 'initialConcurrency')");
  const Json* initial = field(config, "initialConcurrency");
  const Json* max_active = field(config, "maxActiveAgents");
  if (relational_gt(initial, max_active)) {
    issues.push_back("swarm.initialConcurrency (" + js_string(initial) + ") exceeds swarm.maxActiveAgents (" + js_string(max_active) + ")");
  }
  const Json* headroom = field(config, "headroomMiB");
  const Json* budget = field(config, "memoryBudgetMiB");
  if (relational_ge(headroom, budget)) {
    issues.push_back("swarm.headroomMiB (" + js_string(headroom) + ") must be smaller than swarm.memoryBudgetMiB (" + js_string(budget) + ")");
  }
  for (const char* name : {"initialConcurrency", "maxActiveAgents", "readyQueueSize", "memoryBudgetMiB", "headroomMiB"}) {
    if (!is_positive_integer(field(config, name))) {
      issues.push_back(std::string("swarm.") + name + " must be a positive integer");
    }
  }
  for (const char* label : {"pools", "buffers"}) {
    const Json* group = field(config, label);
    if (group == nullptr || group->is_null()) {
      throw type_error("Cannot convert undefined or null to object");
    }
    for (std::string& issue : entry_issues(*group, label)) issues.push_back(std::move(issue));
  }
  return issues;
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> swarmConfigIssues(const cppan::Json& config) {
  try {
    return collect_issues(config);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> assertSwarmConfig(const cppan::Json& config) {
  try {
    const std::vector<std::string> issues = collect_issues(config);
    if (!issues.empty()) {
      std::string message = "Invalid swarm config: ";
      for (std::size_t i = 0; i < issues.size(); ++i) {
        if (i != 0) message += "; ";
        message += issues[i];
      }
      return cppan::unexpected(plain_error(std::move(message)));
    }
    return opaque_undefined();
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

namespace {
enum class SpecKind { boolean, typesafe, string, trimmed, path, enumeration, positive, nonNegative, ratio, hookEvents, webSearchEngines, strings, swarm };
struct FieldSpec {
  std::string name;
  SpecKind kind;
  bool bool_fallback = false;
  std::string str_fallback;
  std::vector<std::string> values;
  double number_fallback = 0;
  std::optional<double> min_value;
  std::optional<double> max_value;
};
[[nodiscard]] FieldSpec make_bool(const char* name, bool fb) { FieldSpec f; f.name = name; f.kind = SpecKind::boolean; f.bool_fallback = fb; return f; }
[[nodiscard]] FieldSpec make_typesafe(const char* name) { FieldSpec f; f.name = name; f.kind = SpecKind::typesafe; f.str_fallback = "auto"; return f; }
[[nodiscard]] FieldSpec make_str(SpecKind kind, const char* name, const char* fb) { FieldSpec f; f.name = name; f.kind = kind; f.str_fallback = fb; return f; }
[[nodiscard]] FieldSpec make_enum(const char* name, std::vector<std::string> values, const char* fb) { FieldSpec f; f.name = name; f.kind = SpecKind::enumeration; f.values = std::move(values); f.str_fallback = fb; return f; }
[[nodiscard]] FieldSpec make_num(SpecKind kind, const char* name, double fb, std::optional<double> mn, std::optional<double> mx) { FieldSpec f; f.name = name; f.kind = kind; f.number_fallback = fb; f.min_value = mn; f.max_value = mx; return f; }
[[nodiscard]] FieldSpec make_list(SpecKind kind, const char* name, std::vector<std::string> values, std::vector<std::string> fallback) { FieldSpec f; f.name = name; f.kind = kind; f.values = std::move(values); f.str_fallback = fallback.empty() ? "" : ""; return f; }
[[nodiscard]] FieldSpec make_swarm(const char* name) { FieldSpec f; f.name = name; f.kind = SpecKind::swarm; return f; }
const std::vector<FieldSpec>& config_spec() {
  static const std::vector<FieldSpec> spec = {
  make_bool("persona", true),
  make_str(SpecKind::trimmed, "personaText", ""),
  make_bool("rules", true),
  make_bool("skills", true),
  make_bool("memory", true),
  make_enum("memoryEmbeddingProvider", {"off", "local", "remote"}, "local"),
  make_str(SpecKind::trimmed, "memoryEmbeddingEndpoint", ""),
  make_str(SpecKind::trimmed, "memoryEmbeddingModel", ""),
  make_str(SpecKind::path, "memoryEmbeddingApiKeyEnv", "MEMORY_EMBEDDING_API_KEY"),
  make_num(SpecKind::positive, "memoryEmbeddingTimeoutMs", 10000.0, std::optional<double>(100.0), std::optional<double>(120000.0)),
  make_num(SpecKind::ratio, "memoryEmbeddingMinScore", 0.25, std::nullopt, std::nullopt),
  make_bool("commands", true),
  make_str(SpecKind::string, "promptCommandPrefix", "dsh-"),
  make_bool("ruleTool", true),
  make_enum("ocrProvider", {"auto", "native", "mineru", "paddle", "off"}, "auto"),
  make_enum("ocrMineruPreset", {"custom", "precise", "agent"}, "custom"),
  make_enum("ocrPaddlePreset", {"custom", "cloud"}, "custom"),
  make_str(SpecKind::path, "ocrMineruEndpoint", ""),
  make_str(SpecKind::path, "ocrMineruApiKeyEnv", ""),
  make_str(SpecKind::path, "ocrPaddleEndpoint", ""),
  make_str(SpecKind::path, "ocrPaddleApiKeyEnv", ""),
  make_enum("responsesMedia", {"auto", "ocr", "off"}, "auto"),
  make_enum("responsesFilePurpose", {"text_recognition", "rich_layout_recognition"}, "text_recognition"),
  make_enum("responsesWebSearch", {"auto", "native", "external", "off"}, "auto"),
  make_bool("responsesToolSearch", true),
  make_bool("responsesCustomPatch", true),
  make_enum("anthropicMedia", {"auto", "ocr", "off"}, "auto"),
  make_enum("anthropicFilePurpose", {"text_recognition", "rich_layout_recognition"}, "text_recognition"),
  make_enum("anthropicWebSearch", {"auto", "native", "external", "off"}, "auto"),
  make_bool("anthropicDeferLoading", true),
  make_enum("anthropicSafetyCheck", {"off", "low", "high"}, "off"),
  make_bool("anthropicTitle", false),
  make_bool("advisor", true),
  make_bool("orchestration", true),
  make_bool("providerExtensions", true),
  make_num(SpecKind::positive, "delegationBudget", 12.0, std::optional<double>(1.0), std::optional<double>(256.0)),
  make_swarm("swarm"),
  make_bool("hooks", true),
  make_bool("customTools", true),
  make_bool("lsp", true),
  make_bool("dap", true),
  make_bool("security", true),
  make_bool("browser", true),
  make_bool("devlex", true),
  make_bool("webSearch", true),
  make_bool("webSearchGuidance", true),
  make_str(SpecKind::path, "webSearchEndpoint", "https://www.bing.com/search"),
  make_list(SpecKind::webSearchEngines, "webSearchEngines", {"exa", "tavily", "serpapi", "semantic-scholar", "openalex", "startpage", "duckduckgo", "ecosia", "google", "mojeek", "bing"}, {}),
  make_str(SpecKind::trimmed, "webSearchOpenAlexMailto", ""),
  make_bool("collab", true),
  make_typesafe("typesafe"),
  make_bool("typesafeApprovals", true),
  make_bool("typesafeQuestions", true),
  make_str(SpecKind::trimmed, "typesafeBaseUrl", ""),
  make_str(SpecKind::trimmed, "typesafeModel", ""),
  make_str(SpecKind::path, "typesafeApiKeyEnv", "TYPESAFE_API_KEY"),
  make_num(SpecKind::ratio, "typesafeApprovalThreshold", 0.9, std::nullopt, std::nullopt),
  make_num(SpecKind::ratio, "typesafeQuestionThreshold", 0.8, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "typesafeTimeoutMs", 10000.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "customToolMaxFiles", 20.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "customToolMaxBytes", 131072.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "customCommandMaxFiles", 32.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "customCommandMaxBytes", 64000.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "customCommandMaxBodyChars", 32000.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "customCommandMaxArgChars", 2000.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "hookTimeoutMs", 10000.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "hookMaxTimeoutMs", 60000.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "hookMaxOutputChars", 64000.0, std::nullopt, std::nullopt),
  make_num(SpecKind::positive, "hookDenyExitCode", 2.0, std::nullopt, std::nullopt),
  make_str(SpecKind::trimmed, "projectHooksPath", ""),
  make_str(SpecKind::trimmed, "userHooksPath", ""),
  make_str(SpecKind::trimmed, "hooksTrustPath", ""),
  make_list(SpecKind::hookEvents, "hookEvents", {"session-start", "pre-tool", "post-tool", "turn-end"}, {}),
  make_str(SpecKind::trimmed, "toolsTrustPath", ""),
  make_bool("magicKeywords", true),
  make_bool("magicKeywordsUltrathink", true),
  make_bool("magicKeywordsChillax", true),
  make_bool("magicKeywordsOrchestrate", true),
  make_bool("magicKeywordsWorkflowz", true),
  make_bool("magicKeywordsJevify", true),
  make_str(SpecKind::path, "projectRulesPath", "rules.md"),
  make_str(SpecKind::path, "userRulesPath", "~/.dsh-pi/rules.md"),
  make_str(SpecKind::path, "projectMemoryPath", "memory.jsonl"),
  make_str(SpecKind::path, "userMemoryPath", "~/.dsh-pi/memory.jsonl"),
  make_str(SpecKind::path, "projectCommandsDir", ".dsh-pi/commands"),
  make_str(SpecKind::path, "userCommandsDir", "~/.dsh-pi/commands"),
  make_str(SpecKind::path, "projectPromptsDir", ".dsh-pi/prompts"),
  make_str(SpecKind::path, "userPromptsDir", "~/.dsh-pi/prompts"),
  make_bool("evolution", true),
  make_str(SpecKind::path, "evolutionServicePath", ""),
  make_str(SpecKind::trimmed, "evolutionCommand", ""),
  make_str(SpecKind::path, "evolutionSkillsRoot", ""),
  make_str(SpecKind::trimmed, "evolutionOptimizerCommand", ""),
  make_str(SpecKind::trimmed, "evolutionEvaluatorCommand", ""),
  make_bool("evolutionAuto", false),
  make_num(SpecKind::positive, "evolutionIntervalMs", 3600000.0, std::optional<double>(50.0), std::optional<double>(86400000.0)),
  make_num(SpecKind::positive, "evolutionAutoBatch", 1.0, std::optional<double>(1.0), std::optional<double>(16.0)),
  make_bool("evolutionAutoApprove", false),
  make_list(SpecKind::strings, "evolutionAutoTargets", {}, {}),
  make_str(SpecKind::trimmed, "evolutionReviewer", "dsh-pi-evolution"),
  make_num(SpecKind::positive, "evolutionTimeoutMs", 600000.0, std::optional<double>(100.0), std::optional<double>(3600000.0)),
  make_num(SpecKind::positive, "evolutionMaxBytes", 524288.0, std::optional<double>(1024.0), std::nullopt),
  make_num(SpecKind::positive, "evolutionMaxFileBytes", 131072.0, std::optional<double>(256.0), std::nullopt),
  make_num(SpecKind::positive, "evolutionMaxFiles", 64.0, std::optional<double>(1.0), std::optional<double>(256.0)),
  make_num(SpecKind::nonNegative, "transportRecoveryRetries", 3.0, std::nullopt, std::optional<double>(10.0)),
  make_num(SpecKind::positive, "transportRecoveryDelayMs", 12000.0, std::optional<double>(1000.0), std::optional<double>(60000.0)),
  make_num(SpecKind::nonNegative, "queueWaitRetries", 4.0, std::nullopt, std::optional<double>(20.0)),
  make_num(SpecKind::positive, "queueWaitDelayMs", 20000.0, std::optional<double>(1000.0), std::optional<double>(60000.0)),
  make_num(SpecKind::positive, "queueWaitMaxDelayMs", 300000.0, std::optional<double>(1000.0), std::optional<double>(3600000.0)),
  make_bool("modelFailover", true),
  };
  return spec;
}
[[nodiscard]] std::string trim_js_whitespace(std::string value) {
  auto is_space = [](unsigned char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'; };
  std::size_t start = 0, end = value.size();
  while (start < end && is_space(static_cast<unsigned char>(value[start]))) ++start;
  while (end > start && is_space(static_cast<unsigned char>(value[end - 1]))) --end;
  return value.substr(start, end - start);
}
double round_positive(const Json* value, double fallback) {
  if (value == nullptr || !value->is_number()) return fallback;
  const double number = value->as_number();
  if (!std::isfinite(number) || number <= 0) return fallback;
  return std::max(1.0, std::round(number));
}
Json parse_swarm_config(const Json& value) {
  const Json* raw = value.is_object() ? &value : nullptr;
  auto raw_field = [&](const char* key) -> const Json* { return raw != nullptr ? raw->find(key) : nullptr; };
  const Json* raw_pools = raw_field("pools");
  if (raw_pools == nullptr || !raw_pools->is_object()) raw_pools = nullptr;
  const Json* raw_buffers = raw_field("buffers");
  if (raw_buffers == nullptr || !raw_buffers->is_object()) raw_buffers = nullptr;
  auto nested = [](const Json* record, const char* key, double fallback) -> double {
    if (record == nullptr) return fallback;
    return round_positive(record->find(key), fallback);
  };
  const Json* enabled = raw_field("enabled");
  Json::Object pools;
  pools.emplace_back("modelRequests", Json::real(nested(raw_pools, "modelRequests", 8.0)));
  pools.emplace_back("fileReads", Json::real(nested(raw_pools, "fileReads", 12.0)));
  pools.emplace_back("searches", Json::real(nested(raw_pools, "searches", 4.0)));
  pools.emplace_back("shellProcesses", Json::real(nested(raw_pools, "shellProcesses", 3.0)));
  pools.emplace_back("heavyProcesses", Json::real(nested(raw_pools, "heavyProcesses", 1.0)));
  Json::Object buffers;
  buffers.emplace_back("previewKiB", Json::real(nested(raw_buffers, "previewKiB", 32.0)));
  buffers.emplace_back("pendingOutputMiB", Json::real(nested(raw_buffers, "pendingOutputMiB", 64.0)));
  buffers.emplace_back("sharedCacheMiB", Json::real(nested(raw_buffers, "sharedCacheMiB", 256.0)));
  Json::Object out;
  out.emplace_back("enabled", Json::boolean(enabled != nullptr && enabled->is_bool() ? enabled->as_bool() : false));
  out.emplace_back("initialConcurrency", Json::real(nested(raw, "initialConcurrency", 4.0)));
  out.emplace_back("maxActiveAgents", Json::real(nested(raw, "maxActiveAgents", 8.0)));
  out.emplace_back("readyQueueSize", Json::real(nested(raw, "readyQueueSize", 32.0)));
  out.emplace_back("memoryBudgetMiB", Json::real(nested(raw, "memoryBudgetMiB", 8192.0)));
  out.emplace_back("headroomMiB", Json::real(nested(raw, "headroomMiB", 1024.0)));
  out.emplace_back("pools", Json::object(std::move(pools)));
  out.emplace_back("buffers", Json::object(std::move(buffers)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json parse_config_field(const FieldSpec& spec, const Json* raw_value) {
  const Json* value = raw_value;
  switch (spec.kind) {
    case SpecKind::boolean:
      return Json::boolean(value != nullptr && value->is_bool() ? value->as_bool() : spec.bool_fallback);
    case SpecKind::typesafe: {
      if (value != nullptr && value->is_bool()) return Json::boolean(value->as_bool());
      if (value != nullptr && value->is_string() && value->as_string() == "auto") return Json::string("auto");
      return Json::string(spec.str_fallback);
    }
    case SpecKind::string:
      return Json::string(value != nullptr && value->is_string() ? value->as_string() : spec.str_fallback);
    case SpecKind::trimmed:
      return Json::string(value != nullptr && value->is_string() ? trim_js_whitespace(value->as_string()) : spec.str_fallback);
    case SpecKind::path: {
      if (value == nullptr || !value->is_string()) return Json::string(spec.str_fallback);
      const std::string cleaned = trim_js_whitespace(value->as_string());
      return Json::string(cleaned.empty() ? spec.str_fallback : cleaned);
    }
    case SpecKind::enumeration: {
      if (value != nullptr && value->is_string()) {
        for (const std::string& candidate : spec.values) if (candidate == value->as_string()) return Json::string(value->as_string());
      }
      return Json::string(spec.str_fallback);
    }
    case SpecKind::positive: {
      if (value == nullptr || !value->is_number()) return Json::real(spec.number_fallback);
      const double number = value->as_number();
      if (!std::isfinite(number) || number <= 0) return Json::real(spec.number_fallback);
      double rounded = std::round(number);
      const double min_value = spec.min_value.value_or(1.0);
      rounded = std::max(min_value, rounded);
      if (spec.max_value.has_value()) rounded = std::min(*spec.max_value, rounded);
      return Json::real(rounded);
    }
    case SpecKind::nonNegative: {
      if (value == nullptr || !value->is_number()) return Json::real(spec.number_fallback);
      const double number = value->as_number();
      if (!std::isfinite(number) || number < 0) return Json::real(spec.number_fallback);
      double rounded = std::round(number);
      if (spec.max_value.has_value()) rounded = std::min(*spec.max_value, rounded);
      return Json::real(rounded);
    }
    case SpecKind::ratio: {
      if (value != nullptr && value->is_number()) {
        const double number = value->as_number();
        if (std::isfinite(number) && number > 0 && number <= 1.0) return Json::real(number);
      }
      return Json::real(spec.number_fallback);
    }
    case SpecKind::hookEvents: {
      auto fallback = [&]() {
        Json::Array out;
        for (const std::string& item : spec.values) out.push_back(Json::string(item));
        return Json::array(std::move(out));
      };
      if (value == nullptr || !value->is_array()) return fallback();
      bool valid = true;
      for (const Json& item : value->as_array()) {
        if (!item.is_string() || std::find(spec.values.begin(), spec.values.end(), item.as_string()) == spec.values.end()) { valid = false; break; }
      }
      return valid ? *value : fallback();
    }
    case SpecKind::webSearchEngines: {
      auto fallback = [&]() {
        Json::Array out;
        for (const std::string& item : spec.values) out.push_back(Json::string(item));
        return Json::array(std::move(out));
      };
      if (value == nullptr || !value->is_array()) return fallback();
      Json::Array unique;
      for (const Json& item : value->as_array()) {
        if (!item.is_string()) continue;
        if (std::find(spec.values.begin(), spec.values.end(), item.as_string()) == spec.values.end()) continue;
        bool seen = false;
        for (const Json& prior : unique) if (prior.is_string() && prior.as_string() == item.as_string()) { seen = true; break; }
        if (!seen) unique.push_back(item);
      }
      return unique.empty() ? fallback() : Json::array(std::move(unique));
    }
    case SpecKind::strings: {
      if (value == nullptr || !value->is_array()) return Json::array();
      Json::Array unique;
      for (const Json& item : value->as_array()) {
        if (!item.is_string()) continue;
        const std::string cleaned = trim_js_whitespace(item.as_string());
        if (cleaned.empty()) continue;
        bool seen = false;
        for (const Json& prior : unique) if (prior.is_string() && prior.as_string() == cleaned) { seen = true; break; }
        if (!seen) unique.push_back(Json::string(cleaned));
      }
      return Json::array(std::move(unique));
    }
    case SpecKind::swarm:
      return parse_swarm_config(value != nullptr ? *value : Json::object());
  }
  return Json();
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> resolveConfig(const cppan::Json& input) {
  if (input.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'persona')"));
  if (!input.is_object()) {
    // primitives/arrays behave like an object with no matching own keys
  }
  Json::Object target;
  for (const FieldSpec& spec : config_spec()) {
    const Json* raw = input.is_object() ? input.find(spec.name) : nullptr;
    target.emplace_back(spec.name, parse_config_field(spec, raw));
  }
  return Json::object(std::move(target));
}

}  // namespace config
