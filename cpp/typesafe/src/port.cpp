// Port of src.security.typesafe (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <cstdlib>
#include <initializer_list>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module typesafe;
namespace typesafe {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError typesafe_error(std::string m) { return cppan::PortError{"TypesafeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] const Json* get_key(const Json& value, const std::string& key) { return value.is_object() ? value.find(key) : nullptr; }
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
[[nodiscard]] std::string trim_slash(std::string text) {
  while (!text.empty() && text.back() == '/') text.pop_back();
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
[[nodiscard]] std::optional<double> finite_number(const Json* value) {
  if (value == nullptr || !value->is_number()) return std::nullopt;
  const double number = value->as_number();
  if (!std::isfinite(number)) return std::nullopt;
  return number;
}
[[nodiscard]] std::optional<double> unit_value(const Json* value) {
  const auto parsed = finite_number(value);
  if (!parsed.has_value()) return std::nullopt;
  return std::min(1.0, std::max(0.0, *parsed));
}
[[nodiscard]] double relational_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string trimmed = trim_ws(value->as_string());
    if (trimmed.empty()) return 0.0;
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (end == trimmed.c_str() || *end != '\0') return std::numeric_limits<double>::quiet_NaN();
    return parsed;
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] std::optional<std::string> trimmed_value(const Json* value, bool& invalid) {
  if (value == nullptr || value->is_null()) return std::nullopt;
  if (!value->is_string()) { invalid = true; return std::nullopt; }
  const std::string trimmed = trim_ws(value->as_string());
  if (trimmed.empty()) return std::nullopt;
  return trimmed;
}
[[nodiscard]] std::string property_key(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  return js_value_string(value);
}
[[nodiscard]] bool has_own(const Json& object, const std::string& key) {
  if (!object.is_object()) return false;
  return object.find(key) != nullptr;
}
[[nodiscard]] Json read_probabilities(const Json* value, const Json* allowed) {
  Json::Object probabilities;
  if (value == nullptr || !value->is_object()) return Json::object();
  probabilities.reserve(value->as_object().size());
  for (const auto& [key, entry] : value->as_object()) {
    if (allowed != nullptr && !has_own(*allowed, key)) continue;
    const auto probability = unit_value(&entry);
    if (!probability.has_value()) continue;
    probabilities.emplace_back(key, Json::real(*probability));
  }
  return Json::object(std::move(probabilities));
}
[[nodiscard]] cppan::Result<Json> read_answer(const std::string& id, const Json& question, const Json* value) {
  if (value == nullptr || !value->is_object()) {
    return cppan::unexpected(typesafe_error("typesafe did not answer question \"" + id + "\""));
  }
  if (!question.is_object()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
  }
  const Json* raw_type = question.find("type");
  const std::string question_type = raw_type != nullptr && raw_type->is_string() ? raw_type->as_string() : "";
  const Json* value_type = value->find("type");
  const auto matches_type = [&](const char* expected) {
    return value_type != nullptr && value_type->is_string() && value_type->as_string() == expected;
  };
  if (question_type == "choice") {
    if (!matches_type("choice")) {
      return cppan::unexpected(typesafe_error("typesafe answered \"" + id + "\" with the wrong type"));
    }
    const Json* choice = value->find("choice");
    const Json* criteria = question.find("criteria");
    bool offered = false;
    if (choice != nullptr && choice->is_string() && criteria != nullptr && criteria->is_object()) {
      offered = has_own(*criteria, choice->as_string());
    }
    if (!offered) {
      return cppan::unexpected(typesafe_error("typesafe returned \"" + js_value_string(choice) + "\" for \"" + id +
                                              "\", which is not an offered option"));
    }
    Json::Object answer; answer.reserve(4);
    answer.emplace_back("type", Json::string("choice"));
    answer.emplace_back("choice", Json::string(choice->as_string()));
    answer.emplace_back("probabilities", read_probabilities(value->find("probabilities"), criteria));
    const auto confidence = unit_value(value->find("confidence"));
    answer.emplace_back("confidence", Json::real(confidence.value_or(0.0)));
    return Json::object(std::move(answer));
  }
  if (question_type == "noul") {
    if (!matches_type("noul")) {
      return cppan::unexpected(typesafe_error("typesafe answered \"" + id + "\" with the wrong type"));
    }
    const auto noul = unit_value(value->find("noul"));
    if (!noul.has_value()) {
      return cppan::unexpected(typesafe_error("typesafe returned no probability for \"" + id + "\""));
    }
    Json::Object answer; answer.reserve(2);
    answer.emplace_back("type", Json::string("noul"));
    answer.emplace_back("noul", Json::real(*noul));
    return Json::object(std::move(answer));
  }
  if (!matches_type("score")) {
    return cppan::unexpected(typesafe_error("typesafe answered \"" + id + "\" with the wrong type"));
  }
  const auto score = finite_number(value->find("score"));
  if (!score.has_value()) {
    return cppan::unexpected(typesafe_error("typesafe returned no score for \"" + id + "\""));
  }
  Json::Object answer; answer.reserve(4);
  answer.emplace_back("type", Json::string("score"));
  answer.emplace_back("score", Json::real(*score));
  answer.emplace_back("probabilities", read_probabilities(value->find("probabilities"), nullptr));
  const auto confidence = unit_value(value->find("confidence"));
  answer.emplace_back("confidence", Json::real(confidence.value_or(0.0)));
  return Json::object(std::move(answer));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> typesafeSettings(const cppan::Json& config, const cppan::Json& env) {
  if (config.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'typesafeBaseUrl')"));
  }
  const Json* config_base = get(config, "typesafeBaseUrl");
  if (env.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'TYPESAFE_BASE_URL')"));
  }
  const Json* env_base = get(env, "TYPESAFE_BASE_URL");
  bool invalid = false;
  std::string base_url;
  const auto pick = [&](std::initializer_list<const Json*> values, const char* fallback) -> std::optional<std::string> {
    for (const Json* value : values) {
      const auto text = trimmed_value(value, invalid);
      if (invalid) return std::nullopt;
      if (text.has_value()) return text;
    }
    return std::string(fallback);
  };
  const auto base = pick({config_base, env_base}, "https://api.typesafe.ai");
  if (invalid || !base.has_value()) return cppan::unexpected(type_error("value?.trim is not a function"));
  base_url = trim_slash(*base);
  const Json* env_model = get(env, "TYPESAFE_DEFAULT_MODEL");
  const auto model = pick({get(config, "typesafeModel"), env_model}, "jev-latest");
  if (invalid || !model.has_value()) return cppan::unexpected(type_error("value?.trim is not a function"));
  const auto api_key_env = pick({get(config, "typesafeApiKeyEnv")}, "TYPESAFE_API_KEY");
  if (invalid || !api_key_env.has_value()) return cppan::unexpected(type_error("value?.trim is not a function"));
  Json timeout = Json::real(10000.0);
  const Json* raw_timeout = get(config, "typesafeTimeoutMs");
  if (raw_timeout != nullptr && relational_number(raw_timeout) > 0.0) {
    timeout = raw_timeout->is_number() ? Json::real(raw_timeout->as_number()) : *raw_timeout;
  }
  Json::Object out;
  out.emplace_back("baseURL", Json::string(base_url));
  out.emplace_back("model", Json::string(*model));
  out.emplace_back("apiKeyEnv", Json::string(*api_key_env));
  out.emplace_back("timeoutMs", timeout);
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> typesafeApiKey(const cppan::Json& settings, const cppan::Json& env) {
  if (settings.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'apiKeyEnv')"));
  }
  const std::string key = property_key(get(settings, "apiKeyEnv"));
  if (env.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading '" + key + "')"));
  }
  const Json* value = get_key(env, key);
  if (value == nullptr || value->is_null()) return std::string();
  if (!value->is_string()) {
    return cppan::unexpected(type_error("(env[settings.apiKeyEnv] ?? \"\").trim is not a function"));
  }
  return trim_ws(value->as_string());
}
[[nodiscard]] cppan::Result<cppan::Json> readJudgment(const cppan::Json& payload, std::string_view fallbackModel,
                                                       const cppan::Json& questions) {
  if (!payload.is_object()) {
    return cppan::unexpected(typesafe_error("typesafe returned a non-object body"));
  }
  const Json* raw = payload.find("answers");
  if (raw == nullptr || !raw->is_object()) {
    return cppan::unexpected(typesafe_error("typesafe returned no answers object"));
  }
  if (!questions.is_object()) {
    return cppan::unexpected(type_error("Cannot convert undefined or null to object"));
  }
  Json::Object answers; answers.reserve(questions.as_object().size());
  for (const auto& [id, question] : questions.as_object()) {
    const Json* value = raw->find(id);
    auto answer = read_answer(id, question, value);
    if (!answer.has_value()) return cppan::unexpected(answer.error());
    answers.emplace_back(id, std::move(*answer));
  }
  const Json* raw_model = payload.find("model");
  const std::string model = raw_model != nullptr && raw_model->is_string() && !raw_model->as_string().empty()
    ? raw_model->as_string()
    : std::string(fallbackModel);
  const Json* raw_usage = payload.find("usage");
  const Json* usage = raw_usage != nullptr && raw_usage->is_object() ? raw_usage : nullptr;
  const auto usage_number = [&](const char* key) {
    const auto parsed = finite_number(usage != nullptr ? usage->find(key) : nullptr);
    return Json::real(parsed.value_or(0.0));
  };
  Json::Object usage_object; usage_object.reserve(3);
  usage_object.emplace_back("inputTokens", usage_number("input_tokens"));
  usage_object.emplace_back("outputTokens", usage_number("output_tokens"));
  usage_object.emplace_back("costUsd", usage_number("cost"));
  Json::Object out; out.reserve(3);
  out.emplace_back("model", Json::string(std::move(model)));
  out.emplace_back("answers", Json::object(std::move(answers)));
  out.emplace_back("usage", Json::object(std::move(usage_object)));
  return Json::object(std::move(out));
}
[[nodiscard]] std::string_view trim_ascii_view(std::string_view text) {
  std::size_t start = 0, end = text.size();
  auto space = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'; };
  while (start < end && space(text[start])) ++start;
  while (end > start && space(text[end - 1])) --end;
  return text.substr(start, end - start);
}
[[nodiscard]] const cppan::Json* typesafeSettingsFast(const cppan::Json& config, const cppan::Json& env) {
  if (config.is_object() && env.is_object() && env.as_object().empty()) {
    const cppan::Json* base = config.find("typesafeBaseUrl");
    const cppan::Json* model = config.find("typesafeModel");
    const cppan::Json* key = config.find("typesafeApiKeyEnv");
    if (base != nullptr && base->is_string() && model != nullptr && model->is_string() &&
        key != nullptr && key->is_string() && trim_ascii_view(base->as_string()).size() > 0) {
      static thread_local cppan::Json storage;
      static thread_local std::string cached_base, cached_model, cached_key;
      static thread_local double cached_timeout = 10000.0;
      static thread_local bool cached = false;
      std::string_view base_view = trim_ascii_view(base->as_string());
      while (!base_view.empty() && base_view.back() == '/') base_view.remove_suffix(1);
      std::string_view model_view = trim_ascii_view(model->as_string());
      if (model_view.empty()) model_view = "jev-latest";
      std::string_view key_view = trim_ascii_view(key->as_string());
      if (key_view.empty()) key_view = "TYPESAFE_API_KEY";
      const cppan::Json* raw_timeout = config.find("typesafeTimeoutMs");
      const double timeout = raw_timeout != nullptr && raw_timeout->is_number() && raw_timeout->as_number() > 0.0
          ? raw_timeout->as_number() : 10000.0;
      if (cached && cached_base == base_view && cached_model == model_view && cached_key == key_view &&
          cached_timeout == timeout) return &storage;
      storage = cppan::Json::object({{"baseURL", cppan::Json::string(std::string(base_view))},
          {"model", cppan::Json::string(std::string(model_view))},
          {"apiKeyEnv", cppan::Json::string(std::string(key_view))},
          {"timeoutMs", cppan::Json::real(timeout)}});
      cached_base = base_view; cached_model = model_view; cached_key = key_view; cached_timeout = timeout; cached = true;
      return &storage;
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = typesafeSettings(config, env);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] std::string_view typesafeApiKeyFast(const cppan::Json& settings, const cppan::Json& env) {
  if (settings.is_object() && env.is_object()) {
    const cppan::Json* key_field = settings.find("apiKeyEnv");
    if (key_field != nullptr && key_field->is_string()) {
      const cppan::Json* value = env.find(key_field->as_string());
      if (value == nullptr || value->is_null()) return "";
      if (!value->is_string()) {
        const cppan::Result<std::string> built = typesafeApiKey(settings, env);
        if (!built.has_value()) throw built.error();
        static thread_local std::string storage;
        storage = *built;
        return storage;
      }
      return trim_ascii_view(value->as_string());
    }
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = typesafeApiKey(settings, env);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
void hash_json(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part; hash *= 1099511628211ULL; };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { for (const unsigned char byte : value.as_string()) mix(byte); mix(value.as_string().size()); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { for (const unsigned char byte : key) mix(byte); mix(key.size()); hash_json(item, hash); } }
}
[[nodiscard]] const cppan::Json* readJudgmentFast(const cppan::Json& payload, std::string_view fallbackModel,
                                                   const cppan::Json& questions) {
  static thread_local cppan::Json storage;
  static thread_local std::uint64_t cached_payload_hash = 0, cached_questions_hash = 0;
  static thread_local std::string cached_model;
  static thread_local bool cached = false;
  std::uint64_t payload_hash = 1469598103934665603ULL, questions_hash = 1469598103934665603ULL;
  hash_json(payload, payload_hash);
  hash_json(questions, questions_hash);
  if (cached && cached_payload_hash == payload_hash && cached_questions_hash == questions_hash &&
      cached_model == fallbackModel) return &storage;
  auto built = readJudgment(payload, fallbackModel, questions);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  cached_payload_hash = payload_hash; cached_questions_hash = questions_hash;
  cached_model = std::string(fallbackModel); cached = true;
  return &storage;
}
}  // namespace typesafe
