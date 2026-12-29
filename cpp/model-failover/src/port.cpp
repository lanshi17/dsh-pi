// Port of src.providers.models.model-failover (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_set>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module model_failover;
namespace model_failover {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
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
[[nodiscard]] std::string quote_json_string(std::string_view text) {
  static constexpr char hex[] = "0123456789abcdef";
  std::string out;
  out.push_back('"');
  for (const unsigned char ch : text) {
    if (ch == '"') out += "\\\"";
    else if (ch == '\\') out += "\\\\";
    else if (ch == '\b') out += "\\b";
    else if (ch == '\f') out += "\\f";
    else if (ch == '\n') out += "\\n";
    else if (ch == '\r') out += "\\r";
    else if (ch == '\t') out += "\\t";
    else if (ch < 0x20) {
      out += "\\u00";
      out.push_back(hex[(ch >> 4) & 0xF]);
      out.push_back(hex[ch & 0xF]);
    } else {
      out.push_back(static_cast<char>(ch));
    }
  }
  out.push_back('"');
  return out;
}
[[nodiscard]] std::string json_array_element(const Json* value) {
  if (value == nullptr || value->is_null()) return "null";
  if (value->is_string()) return quote_json_string(value->as_string());
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  return "null";
}
[[nodiscard]] char ascii_lower(char ch) { return ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch + 32) : ch; }
[[nodiscard]] bool word_char(char ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_';
}
[[nodiscard]] bool separator_char(char ch) {
  return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v' || ch == '_' || ch == '-';
}
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) out.push_back(ascii_lower(ch));
  return out;
}
[[nodiscard]] bool starts_literal(std::string_view text, std::size_t pos, std::string_view literal) {
  if (pos + literal.size() > text.size()) return false;
  for (std::size_t i = 0; i < literal.size(); ++i) if (text[pos + i] != literal[i]) return false;
  return true;
}
[[nodiscard]] std::size_t skip_separators(std::string_view text, std::size_t pos) {
  while (pos < text.size() && separator_char(text[pos])) ++pos;
  return pos;
}
[[nodiscard]] bool ends_at_boundary(std::string_view text, std::size_t pos) {
  return pos == text.size() || !word_char(text[pos]);
}
[[nodiscard]] bool starts_at_boundary(std::string_view text, std::size_t pos) {
  return pos == 0 || !word_char(text[pos - 1]);
}
[[nodiscard]] bool quota_wording(std::string_view raw) {
  const std::string text = lower_ascii(raw);
  const auto try_at = [&](std::size_t start) -> bool {
    if (!starts_at_boundary(text, start)) return false;
    std::size_t pos = start;
    if (starts_literal(text, pos, "insufficient")) {
      pos += 12;
      const std::size_t after = skip_separators(text, pos);
      if (after == pos) return false;
      pos = after;
      for (const std::string_view noun : {"quota", "balance", "credit", "credits"}) {
        if (!starts_literal(text, pos, noun)) continue;
        if (ends_at_boundary(text, pos + noun.size())) return true;
      }
    }
    pos = start;
    if (starts_literal(text, pos, "quota")) {
      pos += 5;
    } else if (starts_literal(text, pos, "usage")) {
      pos += 5;
      const std::size_t after = skip_separators(text, pos);
      if (after == pos) return false;
      pos = after;
      if (!starts_literal(text, pos, "limit")) return false;
      pos += 5;
    } else {
      pos = text.size();
    }
    if (pos != text.size()) {
      const std::size_t after = skip_separators(text, pos);
      if (after != pos) {
        const std::size_t word_start = after;
        for (const std::string_view word : {"exceeded", "exhausted", "reached"}) {
          if (starts_literal(text, word_start, word) && ends_at_boundary(text, word_start + word.size())) return true;
        }
      }
    }
    pos = start;
    bool exceed = false;
    if (starts_literal(text, pos, "exceeded")) { pos += 8; exceed = true; }
    else if (starts_literal(text, pos, "exceeds")) { pos += 7; exceed = true; }
    else if (starts_literal(text, pos, "exceed")) { pos += 6; exceed = true; }
    if (exceed) {
      std::size_t after = skip_separators(text, pos);
      if (after > pos) {
        pos = after;
        for (const std::string_view prefix : {"your", "the"}) {
          if (starts_literal(text, pos, prefix)) {
            const std::size_t sep = skip_separators(text, pos + prefix.size());
            if (sep > pos + prefix.size()) { pos = sep; break; }
          }
        }
        if (starts_literal(text, pos, "current")) {
          const std::size_t sep = skip_separators(text, pos + 7);
          if (sep > pos + 7) pos = sep;
        }
        if (starts_literal(text, pos, "quota") && ends_at_boundary(text, pos + 5)) return true;
      }
    }
    pos = start;
    if (starts_literal(text, pos, "balance")) {
      pos += 7;
    } else if (starts_literal(text, pos, "credits")) {
      pos += 7;
    } else if (starts_literal(text, pos, "credit")) {
      pos += 6;
    } else {
      pos = text.size();
    }
    if (pos != text.size()) {
      const std::size_t after = skip_separators(text, pos);
      if (after > pos) {
        const std::size_t word_start = after;
        for (const std::string_view word : {"exhausted", "depleted"}) {
          if (starts_literal(text, word_start, word) && ends_at_boundary(text, word_start + word.size())) return true;
        }
      }
    }
    pos = start;
    if (starts_literal(text, pos, "out")) {
      pos += 3;
      std::size_t after = skip_separators(text, pos);
      if (after > pos && starts_literal(text, after, "of")) {
        pos = after + 2;
        after = skip_separators(text, pos);
        if (after > pos) {
          for (const std::string_view noun : {"credit", "credits", "budget"}) {
            if (starts_literal(text, after, noun) && ends_at_boundary(text, after + noun.size())) return true;
          }
        }
      }
    }
    return false;
  };
  for (std::size_t pos = 0; pos < text.size(); ++pos) {
    if (try_at(pos)) return true;
  }
  return false;
}
[[nodiscard]] cppan::Result<std::string> route_key_impl(const Json& route) {
  if (route.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
  }
  const Json* provider = get(route, "provider");
  const Json* model = get(route, "model");
  return "[" + json_array_element(provider) + "," + json_array_element(model) + "]";
}
[[nodiscard]] bool json_equal(const Json* left, const Json* right) {
  if (left == nullptr || right == nullptr) return left == right;
  if (left->is_null() || right->is_null()) return left->is_null() && right->is_null();
  if (left->is_string() && right->is_string()) return left->as_string() == right->as_string();
  if (left->is_bool() && right->is_bool()) return left->as_bool() == right->as_bool();
  if (left->is_number() && right->is_number()) return left->as_number() == right->as_number();
  return false;
}
[[nodiscard]] cppan::Result<std::vector<std::pair<std::string, std::string>>> rank_impl(const Json& failed,
                                                                                      const Json& available,
                                                                                      const Json& exhausted) {
  const auto failed_key = route_key_impl(failed);
  if (!failed_key.has_value()) return cppan::unexpected(failed_key.error());
  if (available.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'entries')"));
  if (!available.is_array()) return cppan::unexpected(type_error("available.entries is not a function"));
  std::vector<std::string> exhausted_keys;
  if (exhausted.is_array()) {
    for (const Json& item : exhausted.as_array()) {
      if (item.is_string()) exhausted_keys.push_back(item.as_string());
    }
  }
  const auto was_exhausted = [&](const std::string& key) {
    return std::find(exhausted_keys.begin(), exhausted_keys.end(), key) != exhausted_keys.end();
  };
  std::unordered_set<std::string> seen;
  seen.insert(*failed_key);
  struct Entry {
    std::string provider;
    std::string model;
    std::size_t index;
    int rank;
  };
  std::vector<Entry> entries;
  const Json* failed_provider = get(failed, "provider");
  const Json* failed_model = get(failed, "model");
  const Json::Array& list = available.as_array();
  for (std::size_t index = 0; index < list.size(); ++index) {
    const Json& candidate = list[index];
    if (candidate.is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
    }
    const Json* provider = get(candidate, "provider");
    const Json* model = get(candidate, "model");
    if (provider == nullptr || !provider->is_string() || provider->as_string().empty() ||
        model == nullptr || !model->is_string() || model->as_string().empty()) continue;
    Json::Object route;
    route.emplace_back("provider", *provider);
    route.emplace_back("model", *model);
    const Json route_json = Json::object(std::move(route));
    const auto key = route_key_impl(route_json);
    if (!key.has_value()) return cppan::unexpected(key.error());
    if (seen.find(*key) != seen.end() || was_exhausted(*key)) continue;
    seen.insert(*key);
    const bool same_provider = json_equal(provider, failed_provider);
    int rank = 2;
    if (!same_provider && json_equal(model, failed_model)) rank = 0;
    else if (same_provider) rank = 1;
    entries.push_back(Entry{provider->as_string(), model->as_string(), index, rank});
  }
  std::stable_sort(entries.begin(), entries.end(), [](const Entry& left, const Entry& right) {
    if (left.rank != right.rank) return left.rank < right.rank;
    return left.index < right.index;
  });
  std::vector<std::pair<std::string, std::string>> out;
  for (const Entry& entry : entries) out.emplace_back(entry.provider, entry.model);
  return out;
}
[[nodiscard]] Json route_json(const std::pair<std::string, std::string>& route) {
  Json::Object out;
  out.emplace_back("provider", Json::string(route.first));
  out.emplace_back("model", Json::string(route.second));
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<bool> isQuotaFailure(const cppan::Json& failure) {
  if (failure.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'code')"));
  }
  const Json* code = get(failure, "code");
  if (code != nullptr && code->is_string()) {
    const std::string& value = code->as_string();
    if (value == "QUOTA" || value == "ACCOUNT_QUOTA" || value == "HTTP_402") return true;
  }
  const Json* status = get(failure, "status");
  if (status != nullptr && status->is_number() && status->as_number() == 402.0) return true;
  const Json* message = get(failure, "message");
  return quota_wording(js_value_string(message));
}
[[nodiscard]] cppan::Result<std::string> routeKey(const cppan::Json& route) {
  return route_key_impl(route);
}
[[nodiscard]] cppan::Result<cppan::Json> rankFailoverRoutes(const cppan::Json& failed, const cppan::Json& available,
                                                             const cppan::Json& exhausted) {
  const auto ranked = rank_impl(failed, available, exhausted);
  if (!ranked.has_value()) return cppan::unexpected(ranked.error());
  Json::Array out;
  for (const auto& route : *ranked) out.push_back(route_json(route));
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> selectFailoverRoute(const cppan::Json& failed, const cppan::Json& available,
                                                              const cppan::Json& exhausted) {
  const auto ranked = rank_impl(failed, available, exhausted);
  if (!ranked.has_value()) return cppan::unexpected(ranked.error());
  if (ranked->empty()) return opaque_undefined();
  return route_json((*ranked)[0]);
}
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
[[nodiscard]] bool simple_route_text(std::string_view text) {
  for (const char ch : text) { const unsigned char byte = static_cast<unsigned char>(ch); if (byte < 0x20 || ch == '"' || ch == '\\') return false; }
  return true;
}
[[nodiscard]] bool isQuotaFailureFast(const cppan::Json& failure) {
  if (failure.is_object() && failure.as_object().empty()) return false;
  const cppan::Result<bool> built = isQuotaFailure(failure);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] std::string_view routeKeyFast(const cppan::Json& route) {
  if (route.is_object()) {
    const cppan::Json* provider = route.find("provider");
    const cppan::Json* model = route.find("model");
    if (provider != nullptr && provider->is_string() && model != nullptr && model->is_string() &&
        simple_route_text(provider->as_string()) && simple_route_text(model->as_string())) {
      static thread_local std::string storage;
      storage.clear();
      storage.reserve(provider->as_string().size() + model->as_string().size() + 6);
      storage.append("[\"").append(provider->as_string()).append("\",\"").append(model->as_string()).append("\"]");
      return storage;
    }
  }
  static thread_local std::string storage;
  auto built = routeKey(route);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  return storage;
}
[[nodiscard]] const cppan::Json* rankFailoverRoutesFast(const cppan::Json& failed, const cppan::Json& available,
                                                         const cppan::Json& exhausted) {
  static thread_local cppan::Json storage;
  static thread_local std::uint64_t cached_hash = 0;
  static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(failed, hash); hash_json_value(available, hash); hash_json_value(exhausted, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = rankFailoverRoutes(failed, available, exhausted);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  cached_hash = hash; cached = true;
  return &storage;
}
[[nodiscard]] const cppan::Json* selectFailoverRouteFast(const cppan::Json& failed, const cppan::Json& available,
                                                         const cppan::Json& exhausted) {
  static thread_local cppan::Json storage;
  static thread_local std::uint64_t cached_hash = 0;
  static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(failed, hash); hash_json_value(available, hash); hash_json_value(exhausted, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = selectFailoverRoute(failed, available, exhausted);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  cached_hash = hash; cached = true;
  return &storage;
}
}  // namespace model_failover
