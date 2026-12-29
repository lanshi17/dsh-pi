// Port of src.evolution.ledger (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/ledger_support.hpp"
module ledger;
namespace ledger {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json opaque_nan() { return Json::object({{"$opaque", Json::string("NaN")}}); }
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  const bool negative = value < 0;
  const double absolute = std::fabs(value);
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), absolute, std::chars_format::scientific);
  if (result.ec != std::errc()) return "NaN";
  const std::string scientific(buffer, result.ptr);
  const std::size_t epos = scientific.find('e');
  if (epos == std::string::npos) return scientific;
  std::string digits;
  for (std::size_t i = 0; i < epos; ++i) if (scientific[i] != '.') digits.push_back(scientific[i]);
  while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
  const int exponent = std::stoi(scientific.substr(epos + 1));
  const int n = exponent + 1;
  const std::size_t k = digits.size();
  std::string out;
  if (n > 0 && static_cast<std::size_t>(n) >= k && n <= 21) {
    out = digits;
    out.append(static_cast<std::size_t>(n) - k, '0');
  } else if (n > 0 && n <= 21) {
    out = digits.substr(0, static_cast<std::size_t>(n)) + "." + digits.substr(static_cast<std::size_t>(n));
  } else if (n <= 0 && n > -6) {
    out = "0.";
    out.append(static_cast<std::size_t>(-n), '0');
    out += digits;
  } else {
    out = digits.substr(0, 1);
    if (k > 1) out += "." + digits.substr(1);
    out.push_back('e');
    const int e = n - 1;
    out += e >= 0 ? "+" : "-";
    out += std::to_string(e >= 0 ? e : -e);
  }
  if (negative) out.insert(out.begin(), '-');
  return out;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) return js_number(value->as_number());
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
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.push_back(js_numbers(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item));
    return Json::object(std::move(fields));
  }
  return value;
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] bool strict_equal(const Json* left, const Json* right) {
  if (left == nullptr || right == nullptr) return left == right;
  if (left->is_null() || right->is_null()) return left->is_null() && right->is_null();
  if (left->is_bool() || right->is_bool()) {
    return left->is_bool() && right->is_bool() && left->as_bool() == right->as_bool();
  }
  if (left->is_number() || right->is_number()) {
    return left->is_number() && right->is_number() && left->as_number() == right->as_number();
  }
  if (left->is_string() || right->is_string()) {
    return left->is_string() && right->is_string() && left->as_string() == right->as_string();
  }
  return false;
}
[[nodiscard]] const Json* candidate_id(const Json& value) {
  if (value.is_null()) throw type_error("Cannot read properties of null (reading 'id')");
  return field(value, "id");
}

}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> replaceCandidate(const cppan::Json& ledger, const cppan::Json& candidate) {
  try {
    if (ledger.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'candidates')"));
    const Json* candidates = field(ledger, "candidates");
    if (candidates == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'findIndex')"));
    if (candidates->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'findIndex')"));
    if (!candidates->is_array()) return cppan::unexpected(type_error("ledger.candidates.findIndex is not a function"));
    int existing = -1;
    for (std::size_t i = 0; i < candidates->as_array().size(); ++i) {
      const Json* item_id = candidate_id(candidates->as_array()[i]);
      const Json* cand_id = candidate_id(candidate);
      if (strict_equal(item_id, cand_id)) {
        existing = static_cast<int>(i);
        break;
      }
    }
    Json::Array out;
    if (existing == -1) {
      for (const Json& item : candidates->as_array()) out.push_back(item);
      out.push_back(candidate);
    } else {
      for (std::size_t i = 0; i < candidates->as_array().size(); ++i) {
        if (static_cast<int>(i) == existing) out.push_back(candidate);
        else out.push_back(candidates->as_array()[i]);
      }
    }
    const Json* sequence = field(ledger, "sequence");
    Json::Object result;
    result.emplace_back("version", Json::real(1.0));
    result.emplace_back("sequence", sequence == nullptr ? opaque_undefined() : js_numbers(*sequence));
    result.emplace_back("candidates", Json::array(std::move(out)));
    return js_numbers(Json::object(std::move(result)));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> nextCandidateId(const cppan::Json& ledger) {
  if (ledger.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'sequence')"));
  const Json* sequence = field(ledger, "sequence");
  std::string suffix;
  Json value;
  if (sequence == nullptr) {
    suffix = "NaN";
    value = opaque_nan();
  } else if (sequence->is_null()) {
    suffix = "1";
    value = Json::real(1.0);
  } else if (sequence->is_bool()) {
    const double number = sequence->as_bool() ? 2.0 : 1.0;
    suffix = js_number(number);
    value = Json::real(number);
  } else if (sequence->is_number()) {
    const double number = sequence->as_number() + 1.0;
    suffix = js_number(number);
    value = Json::real(number);
  } else if (sequence->is_string()) {
    suffix = sequence->as_string() + "1";
    value = Json::string(suffix);
  } else if (sequence->is_array()) {
    suffix = js_string(sequence) + "1";
    value = Json::string(suffix);
  } else {
    suffix = "[object Object]1";
    value = Json::string(suffix);
  }
  Json::Object out;
  out.emplace_back("id", Json::string("ev-" + suffix));
  out.emplace_back("sequence", std::move(value));
  return js_numbers(Json::object(std::move(out)));
}

namespace {
using cppan::Json;
[[nodiscard]] std::optional<std::string> ledger_dsh_home(const Json& value) {
  if (value.is_string()) return value.as_string();
  if (value.is_null()) return std::string("");
  if (value.is_object() && value.find("$opaque") != nullptr) return std::nullopt;
  return std::nullopt;
}
[[nodiscard]] std::string ledger_data_path(std::string_view cwd, std::string_view name, const Json& dshHome) {
  const auto value = ledger_dsh_home(dshHome);
  std::optional<std::string_view> opt;
  if (value.has_value()) opt = std::string_view(*value);
  return workspace_data_path_for(cwd, name, opt);
}
}  // namespace

[[nodiscard]] cppan::Result<std::string> ledgerPath(std::string_view cwd, const cppan::Json& dshHome) {
  try {
    return ledger_data_path(cwd, "evolution/state.json", dshHome);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<std::string> validationRoot(std::string_view cwd, const cppan::Json& dshHome) {
  try {
    return ledger_data_path(cwd, "evolution/tmp", dshHome);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> loadLedger(std::string_view cwd, const cppan::Json& dshHome) {
  std::string path;
  try {
    path = ledger_data_path(cwd, "evolution/state.json", dshHome);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
  bool missing = false, failed = false;
  std::string reason;
  const std::string raw = read_text_file(path, missing, failed, reason);
  if (missing) {
    Json::Object empty;
    empty.emplace_back("version", Json::real(1.0));
    empty.emplace_back("sequence", Json::real(0.0));
    empty.emplace_back("candidates", Json::array());
    return Json::object(std::move(empty));
  }
  if (failed) return cppan::unexpected(cppan::PortError{"Error", "could not read evolution ledger " + path + ": " + reason});
  Json parsed;
  try {
    parsed = cppan::parse(raw);
  } catch (const cppan::JsonError&) {
    return cppan::unexpected(cppan::PortError{"Error", "evolution ledger " + path + " is not valid JSON"});
  }
  if (!parsed.is_object()) {
    return cppan::unexpected(cppan::PortError{"Error", "evolution ledger " + path + " must be a JSON object"});
  }
  const Json* version = parsed.find("version");
  const Json* sequence = parsed.find("sequence");
  const Json* candidates = parsed.find("candidates");
  bool valid = version != nullptr && version->is_number() && version->as_number() == 1.0;
  if (sequence == nullptr || !sequence->is_number()) valid = false;
  else {
    const double value = sequence->as_number();
    if (!(value == std::floor(value)) || std::fabs(value) > 9007199254740991.0) valid = false;
  }
  if (candidates == nullptr || !candidates->is_array()) valid = false;
  if (!valid) {
    return cppan::unexpected(cppan::PortError{"Error", "evolution ledger " + path + " has an unsupported shape"});
  }
  Json::Object out;
  out.emplace_back("version", Json::real(1.0));
  out.emplace_back("sequence", json_numbers(*sequence));
  out.emplace_back("candidates", json_numbers(*candidates));
  return Json::object(std::move(out));
}

[[nodiscard]] cppan::Result<cppan::Json> saveLedger(std::string_view cwd, const cppan::Json& ledger, const cppan::Json& dshHome) {
  std::string path;
  try {
    path = ledger_data_path(cwd, "evolution/state.json", dshHome);
    const std::string content = dump(ledger, true) + "\n";
    write_atomic(path, content);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
  return opaque_undefined();
}

[[nodiscard]] cppan::Result<cppan::Json> ensureDir(std::string_view path) {
  std::error_code ec;
  std::filesystem::create_directories(path, ec);
  if (ec) return cppan::unexpected(cppan::PortError{"Error", ec.message()});
  return opaque_undefined();
}

}  // namespace ledger
