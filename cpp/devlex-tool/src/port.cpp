// Port of src.tools.devlex.devlex-tool (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module devlex_tool;
namespace devlex_tool {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* field_of(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] std::string string_field(const Json& value, const char* key, std::string fallback = "") {
  const Json* field = field_of(value, key);
  return field != nullptr && field->is_string() ? field->as_string() : fallback;
}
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
[[nodiscard]] std::vector<std::string> string_list(const Json* value) {
  std::vector<std::string> out;
  if (value == nullptr || !value->is_array()) return out;
  for (const Json& item : value->as_array()) {
    if (item.is_string() && !item.as_string().empty()) out.push_back(item.as_string());
  }
  return out;
}
[[nodiscard]] std::string join(const std::vector<std::string>& values, std::string_view separator) {
  std::string out;
  for (std::size_t i = 0; i < values.size(); ++i) {
    if (i != 0) out += separator;
    out += values[i];
  }
  return out;
}
bool append_list_line(std::vector<std::string>& lines, const char* label, const Json* value) {
  const std::vector<std::string> values = string_list(value);
  if (values.empty()) return false;
  lines.push_back(std::string("   ") + label + ": " + join(values, ", "));
  return true;
}
[[nodiscard]] std::string strip_three_spaces(std::string text) {
  if (text.starts_with("   ")) text.erase(0, 3);
  return text;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> formatDevlexPayload(const cppan::Json& payload) {
  if (payload.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'query')"));
  const std::string query = string_field(payload, "query");
  const std::string mode = string_field(payload, "mode", "resolve");
  const std::string domain = string_field(payload, "domain_filter");
  const Json* catalog_field = field_of(payload, "catalog_concepts");
  const std::optional<double> catalog = catalog_field != nullptr && catalog_field->is_number()
      ? std::optional<double>(catalog_field->as_number()) : std::nullopt;
  const std::string retriever = string_field(payload, "retriever");
  std::vector<std::string> header;
  header.push_back("DevLex " + mode + (query.empty() ? "" : " · \"" + query + "\""));
  if (!domain.empty()) header.push_back("domain=" + domain);
  if (catalog.has_value()) header.push_back("catalog=" + js_number(*catalog) + " concepts");
  if (!retriever.empty()) header.push_back(retriever);
  std::string out = join(header, " · ");
  const Json* results_field = field_of(payload, "results");
  const Json* text_field = field_of(payload, "text");
  if (text_field != nullptr && text_field->is_string() && (results_field == nullptr || !results_field->is_array())) {
    return text_field->as_string();
  }
  std::vector<const Json*> results;
  if (results_field != nullptr && results_field->is_array()) {
    for (const Json& item : results_field->as_array()) {
      if (item.is_object()) results.push_back(&item);
    }
  }
  std::vector<std::string> lines;
  lines.push_back(out);
  if (results.empty()) lines.push_back("No DevLex concepts matched.");
  for (std::size_t index = 0; index < results.size(); ++index) {
    const Json& result = *results[index];
    const std::string canonical = string_field(result, "canonical_term");
    const std::string chinese = string_field(result, "chinese_term");
    const Json* domain_label_field = field_of(result, "domain_label");
    const std::string domain_label = domain_label_field != nullptr && domain_label_field->is_string()
        ? domain_label_field->as_string() : string_field(result, "domain");
    const std::string concept_type = string_field(result, "concept_type");
    const std::string reg = string_field(result, "register");
    const Json* score_field = field_of(result, "score");
    const std::optional<double> score = score_field != nullptr && score_field->is_number()
        ? std::optional<double>(score_field->as_number()) : std::nullopt;
    std::string title = std::to_string(index + 1) + ". " + canonical;
    if (!chinese.empty()) title += " (" + chinese + ")";
    std::vector<std::string> tags;
    if (!domain_label.empty()) tags.push_back(domain_label);
    if (!concept_type.empty()) tags.push_back(concept_type);
    if (!reg.empty()) tags.push_back(reg);
    std::string line = title;
    if (!tags.empty()) line += " [" + join(tags, " · ") + "]";
    if (score.has_value()) line += " · score=" + js_number(*score);
    lines.push_back(std::move(line));
    const std::string definition = string_field(result, "definition");
    if (!definition.empty()) lines.push_back("   definition: " + definition);
    append_list_line(lines, "aliases", field_of(result, "aliases"));
    append_list_line(lines, "slang", field_of(result, "slang"));
    append_list_line(lines, "related", field_of(result, "related_terms"));
    append_list_line(lines, "confusable", field_of(result, "confusable_terms"));
    const std::string disambiguation = string_field(result, "disambiguation");
    if (!disambiguation.empty()) lines.push_back("   disambiguation: " + disambiguation);
    append_list_line(lines, "search_keywords", field_of(result, "search_keywords"));
  }
  const Json* suggested = field_of(payload, "suggested_search_keywords");
  if (suggested != nullptr && suggested->is_object()) {
    std::vector<std::string> temp;
    if (append_list_line(temp, "suggested_search_keywords", field_of(*suggested, "general_english"))) {
      lines.push_back(strip_three_spaces(std::move(temp.back())));
    }
    temp.clear();
    if (append_list_line(temp, "platforms", field_of(*suggested, "platforms"))) {
      lines.push_back(strip_three_spaces(std::move(temp.back())));
    }
  }
  return join(lines, "\n");
}
}  // namespace devlex_tool
