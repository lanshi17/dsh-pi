// Port of src.terminal.core.provider-presets (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_presets;
namespace provider_presets {
namespace {
using cppan::Json;
using U = std::u32string;
constexpr double SWAP = 5.0, COMPACT_PHRASE = 1200.0, PHRASE = 1000.0, EXACT = 600.0, PREFIX = 300.0, COMBINED = 60.0;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool is_undefined_marker(const Json& v) {
  if (!v.is_object()) return false;
  const Json* op = v.find("$opaque");
  return op != nullptr && op->is_string() && op->as_string() == "undefined";
}
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 || cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] bool is_word_cp(std::uint32_t cp) {
  if ((cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z') || (cp >= '0' && cp <= '9')) return true;
  if (cp < 0x80) return false;
  if (cp <= 0x9F || is_ws_cp(cp) || (cp >= 0x2000 && cp <= 0x206F) || (cp >= 0x2190 && cp <= 0x2BFF) || (cp >= 0x3000 && cp <= 0x303F) || (cp >= 0xFE00 && cp <= 0xFE6F)) return false;
  if ((cp >= 0xFF00 && cp <= 0xFF0F) || (cp >= 0xFF1A && cp <= 0xFF20) || (cp >= 0xFF3B && cp <= 0xFF40) || (cp >= 0xFF5B && cp <= 0xFF65) || (cp >= 0x1F000 && cp <= 0x1FAFF)) return false;
  return true;
}
[[nodiscard]] char32_t lower_cp(char32_t cp) {
  if (cp >= 'A' && cp <= 'Z') return cp + 32;
  if (cp >= 0xC0 && cp <= 0xDE && cp != 0xD7) return cp + 32;
  if ((cp >= 0x100 && cp <= 0x137) || (cp >= 0x14A && cp <= 0x177)) return (cp % 2 == 0) ? cp + 1 : cp;
  if (cp >= 0x391 && cp <= 0x3A9 && cp != 0x3A2) return cp + 32;
  if (cp >= 0x410 && cp <= 0x42F) return cp + 32;
  if (cp >= 0x400 && cp <= 0x40F) return cp + 80;
  return cp;
}
[[nodiscard]] U utf8_to_u32(std::string_view text) {
  U out;
  for (std::size_t index = 0; index < text.size();) {
    const auto first = static_cast<unsigned char>(text[index]);
    const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
    if (length == 0 || index + length > text.size()) { out.push_back(static_cast<unsigned char>(text[index])); ++index; continue; }
    char32_t cp = length == 1 ? first : (first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
    bool ok = true;
    for (std::size_t off = 1; off < length; ++off) { const auto next = static_cast<unsigned char>(text[index + off]); if ((next & 0xC0) != 0x80) { ok = false; break; } cp = (cp << 6) | (next & 0x3F); }
    if (!ok) { out.push_back(static_cast<unsigned char>(text[index])); ++index; continue; }
    out.push_back(cp); index += length;
  }
  return out;
}
[[nodiscard]] bool ascii_upper(char32_t cp) { return cp >= 'A' && cp <= 'Z'; }
[[nodiscard]] bool ascii_lower(char32_t cp) { return cp >= 'a' && cp <= 'z'; }
[[nodiscard]] bool ascii_digit(char32_t cp) { return cp >= '0' && cp <= '9'; }
[[nodiscard]] U make_normalized(std::string_view raw) {
  const U input = utf8_to_u32(raw);
  U spaced;
  for (std::size_t i = 0; i < input.size(); ++i) {
    spaced.push_back(input[i]);
    if (i + 1 >= input.size()) continue;
    if ((ascii_upper(input[i]) && ascii_upper(input[i + 1]) && i + 2 < input.size() && ascii_lower(input[i + 2])) || ((ascii_lower(input[i]) || ascii_digit(input[i])) && ascii_upper(input[i + 1]))) spaced.push_back(U' ');
  }
  U out; bool pending = false;
  for (char32_t cp : spaced) {
    cp = lower_cp(cp);
    if (is_word_cp(cp)) { if (pending && !out.empty()) out.push_back(U' '); pending = false; out.push_back(cp); } else pending = true;
  }
  while (!out.empty() && out.back() == U' ') out.pop_back();
  return out;
}
[[nodiscard]] std::vector<U> split_tokens(const U& normalized) {
  std::vector<U> tokens; std::size_t start = 0;
  for (std::size_t i = 0; i <= normalized.size(); ++i) if (i == normalized.size() || normalized[i] == U' ') { if (i > start) tokens.push_back(normalized.substr(start, i - start)); start = i + 1; }
  return tokens;
}
[[nodiscard]] U remove_spaces(const U& text) { U out; for (char32_t cp : text) if (cp != U' ') out.push_back(cp); return out; }
[[nodiscard]] bool starts_with_u(const U& text, const U& prefix) { return text.size() >= prefix.size() && text.compare(0, prefix.size(), prefix) == 0; }
[[nodiscard]] bool contains_u(const std::vector<std::size_t>& values, std::size_t value) { return std::find(values.begin(), values.end(), value) != values.end(); }
struct Word { U text; std::size_t index = 0; std::size_t ordinal = 0; };
struct SearchIndex { U normalized; U compact; std::vector<std::size_t> starts; std::vector<Word> words; };
[[nodiscard]] SearchIndex build_index(std::string_view text) {
  SearchIndex index; index.normalized = make_normalized(text);
  if (index.normalized.empty()) return index;
  const auto tokens = split_tokens(index.normalized);
  std::size_t position = 0, compact_position = 0, ordinal = 0;
  for (const U& token : tokens) { index.starts.push_back(compact_position); index.words.push_back(Word{token, position, ordinal}); position += token.size() + 1; compact_position += token.size(); ++ordinal; }
  index.compact = remove_spaces(index.normalized);
  return index;
}
[[nodiscard]] double with_position(double score, std::size_t index) { return score + static_cast<double>(index) * 0.01; }
struct Match { bool matches = false; double score = 0.0; };
struct CharMatch { bool matches = false; double score = 0.0; std::size_t span = 0; };
[[nodiscard]] CharMatch score_characters(const U& query, const U& text) {
  if (query.empty()) return CharMatch{true, 0.0, 0};
  if (query.size() > text.size()) return CharMatch{};
  std::size_t qi = 0; double score = 0.0; long long first = -1, last = -1, consecutive = 0;
  for (std::size_t i = 0; i < text.size() && qi < query.size(); ++i) {
    if (text[i] != query[qi]) continue;
    if (first < 0) first = static_cast<long long>(i);
    if (last == static_cast<long long>(i) - 1) { ++consecutive; score -= static_cast<double>(consecutive) * 5.0; }
    else { consecutive = 0; if (last >= 0) score += static_cast<double>(static_cast<long long>(i) - last - 1) * 2.0; }
    score += static_cast<double>(i) * 0.1; last = static_cast<long long>(i); ++qi;
  }
  if (qi < query.size()) return CharMatch{};
  return CharMatch{true, score, static_cast<std::size_t>(last - first + 1)};
}
[[nodiscard]] std::optional<Match> score_token_against_word(const U& token, const Word& word) {
  if (word.text == token) return Match{true, with_position(-200.0, word.index)};
  if (starts_with_u(word.text, token)) return Match{true, with_position(-170.0 + static_cast<double>(word.text.size() - token.size()) * 0.5, word.index)};
  if (starts_with_u(token, word.text) && token.size() - word.text.size() <= 2) return Match{true, with_position(-150.0 + static_cast<double>(token.size() - word.text.size()), word.index)};
  const std::size_t substring = word.text.find(token);
  if (substring != U::npos) return Match{true, with_position(-20.0 + static_cast<double>(substring), word.index)};
  const CharMatch chars = score_characters(token, word.text);
  if (!chars.matches) return std::nullopt;
  const double max_span = std::max(static_cast<double>(token.size() + 2), std::ceil(static_cast<double>(token.size()) * 1.8));
  if (static_cast<double>(chars.span) > max_span) return std::nullopt;
  return Match{true, with_position(-40.0 + chars.score, word.index)};
}
[[nodiscard]] std::optional<Match> score_acronym(const U& token, const SearchIndex& index) {
  if (token.size() < 2 || token.size() > 4 || index.words.empty()) return std::nullopt;
  std::size_t qi = 0; long long first = -1, last = -1; std::size_t first_index = 0;
  for (const Word& word : index.words) {
    if (word.text.empty() || word.text[0] != token[qi]) continue;
    if (first < 0) { first = static_cast<long long>(word.ordinal); first_index = word.index; }
    last = static_cast<long long>(word.ordinal); ++qi; if (qi == token.size()) break;
  }
  if (qi < token.size() || first < 0 || last < 0) return std::nullopt;
  const long long span = last - first + 1;
  if (span > static_cast<long long>(token.size()) + 2) return std::nullopt;
  return Match{true, with_position(-30.0 + static_cast<double>(span) * 4.0 - static_cast<double>(token.size()) * 2.0, first_index)};
}
[[nodiscard]] bool boundary_phrase(const U& normalized, std::size_t index, std::size_t length) {
  const bool before = index == 0 || normalized[index - 1] == U' ';
  const std::size_t after_index = index + length;
  return before && (after_index == normalized.size() || normalized[after_index] == U' ');
}
[[nodiscard]] long long word_boundary_phrase(const U& normalized, const U& phrase) {
  if (phrase.empty()) return -1;
  const std::size_t first = normalized.find(phrase);
  if (first == U::npos) return -1;
  if (boundary_phrase(normalized, first, phrase.size())) return static_cast<long long>(first);
  if (first == 0 || normalized[first - 1] == U' ') return -1;
  if (phrase.size() < 3) return -1;
  for (std::size_t at = normalized.find(phrase, first + 1); at != U::npos; at = normalized.find(phrase, at + 1)) if (boundary_phrase(normalized, at, phrase.size())) return static_cast<long long>(at);
  return -1;
}
[[nodiscard]] long long compact_word_start(const SearchIndex& index, const U& needle) {
  if (needle.empty()) return -1;
  const std::size_t first = index.compact.find(needle);
  if (first == U::npos) return -1;
  if (contains_u(index.starts, first)) return static_cast<long long>(first);
  if (needle.size() < 3) return -1;
  for (std::size_t at = index.compact.find(needle, first + 1); at != U::npos; at = index.compact.find(needle, at + 1)) if (contains_u(index.starts, at)) return static_cast<long long>(at);
  return -1;
}
[[nodiscard]] Match score_token_direct(const U& token, const SearchIndex& index) {
  if (token.empty()) return Match{true, 0.0};
  std::optional<Match> best;
  const long long compact_index = compact_word_start(index, token);
  if (compact_index >= 0) best = Match{true, with_position(-140.0, static_cast<std::size_t>(compact_index))};
  for (const Word& word : index.words) { const auto match = score_token_against_word(token, word); if (match.has_value() && (!best.has_value() || match->score < best->score)) best = match; }
  const auto acronym = score_acronym(token, index);
  if (acronym.has_value() && (!best.has_value() || acronym->score < best->score)) best = acronym;
  return best.has_value() ? *best : Match{};
}
[[nodiscard]] std::vector<U> swap_variants(const U& token) {
  std::vector<U> variants;
  for (std::size_t i = 0; i + 1 < token.size(); ++i) {
    if (!((ascii_lower(token[i]) && ascii_digit(token[i + 1])) || (ascii_digit(token[i]) && ascii_lower(token[i + 1])))) continue;
    U variant = token; std::swap(variant[i], variant[i + 1]);
    if (std::find(variants.begin(), variants.end(), variant) == variants.end()) variants.push_back(std::move(variant));
  }
  return variants;
}
[[nodiscard]] Match score_token(const U& token, const std::vector<U>& swaps, const SearchIndex& index) {
  Match best = score_token_direct(token, index);
  if (best.matches) return best;
  for (const U& variant : swaps) {
    const Match match = score_token_direct(variant, index);
    if (!match.matches) continue;
    const double score = match.score + SWAP;
    if (!best.matches || score < best.score) { best.matches = true; best.score = score; }
  }
  return best;
}
struct PreparedQuery { U normalized; std::vector<U> tokens; std::vector<std::vector<U>> swaps; U compact; };
[[nodiscard]] std::optional<PreparedQuery> prepare_query(std::string_view raw) {
  PreparedQuery pq; pq.normalized = make_normalized(raw);
  if (pq.normalized.empty()) return std::nullopt;
  pq.tokens = split_tokens(pq.normalized);
  for (const U& token : pq.tokens) pq.swaps.push_back(swap_variants(token));
  pq.compact = remove_spaces(pq.normalized);
  return pq;
}
[[nodiscard]] Match fuzzy_match_prepared(const PreparedQuery& pq, std::string_view text) {
  const SearchIndex index = build_index(text);
  if (index.words.empty()) return Match{};
  double total = 0.0;
  const long long phrase_index = word_boundary_phrase(index.normalized, pq.normalized);
  if (phrase_index >= 0) { total -= PHRASE; total += static_cast<double>(phrase_index) * 0.01; }
  const long long compact_index = compact_word_start(index, pq.compact);
  if (compact_index >= 0) { total -= COMPACT_PHRASE; total += static_cast<double>(compact_index) * 0.01; }
  for (std::size_t i = 0; i < pq.tokens.size(); ++i) { const Match match = score_token(pq.tokens[i], pq.swaps[i], index); if (!match.matches) return Match{}; total += match.score; }
  return Match{true, total};
}
struct Field { Json text; double penalty = 0.0; };
[[nodiscard]] cppan::Result<U> compact_field_text(const Json& text) {
  if (text.is_string()) return remove_spaces(make_normalized(text.as_string()));
  if (text.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'replace')"));
  if (is_undefined_marker(text)) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'replace')"));
  return cppan::unexpected(type_error("value.replace is not a function"));
}
[[nodiscard]] bool is_subsequence(const U& needle, const U& haystack) {
  if (needle.empty()) return false;
  std::size_t matched = 0;
  for (char32_t cp : haystack) { if (cp != needle[matched]) continue; ++matched; if (matched == needle.size()) return true; }
  return false;
}
using FieldBuilder = std::function<cppan::Result<std::vector<Field>>(const Json&)>;
struct RankedEntry { std::size_t index = 0; double score = 0.0; };
[[nodiscard]] cppan::Result<std::vector<RankedEntry>> rank_indices(const Json& items, const PreparedQuery& pq, const FieldBuilder& builder) {
  std::vector<RankedEntry> ranked; const Json::Array& list = items.as_array();
  for (std::size_t index = 0; index < list.size(); ++index) {
    const auto built = builder(list[index]);
    if (!built.has_value()) return cppan::unexpected(built.error());
    std::vector<Field> candidates; for (const Field& field : *built) if (!(field.text.is_string() && field.text.as_string().empty())) candidates.push_back(field);
    if (candidates.empty()) continue;
    std::vector<U> compacts; for (const Field& field : candidates) { const auto compact = compact_field_text(field.text); if (!compact.has_value()) return cppan::unexpected(compact.error()); compacts.push_back(*compact); }
    bool every = true;
    for (const U& token : pq.tokens) { bool found = false; for (const U& compact : compacts) if (is_subsequence(token, compact)) { found = true; break; } if (!found) { every = false; break; } }
    if (!every) continue;
    std::optional<double> best;
    for (std::size_t fi = 0; fi < candidates.size(); ++fi) {
      const Match match = fuzzy_match_prepared(pq, candidates[fi].text.as_string());
      if (!match.matches) continue;
      double score = match.score + candidates[fi].penalty;
      if (compacts[fi] == pq.compact) { score -= EXACT; } else if (starts_with_u(compacts[fi], pq.compact)) { score -= PREFIX; }
      if (!best.has_value() || score < *best) best = score;
    }
    if (candidates.size() > 1) {
      std::string combined; for (const Field& field : candidates) { if (!combined.empty()) combined += " "; combined += field.text.as_string(); }
      const Match cm = fuzzy_match_prepared(pq, combined);
      if (cm.matches) { const double score = cm.score + COMBINED; if (!best.has_value() || score < *best) best = score; }
    }
    if (best.has_value()) ranked.push_back(RankedEntry{index, *best});
  }
  std::sort(ranked.begin(), ranked.end(), [](const RankedEntry& l, const RankedEntry& r) { return l.score < r.score || (l.score == r.score && l.index < r.index); });
  return ranked;
}
[[nodiscard]] std::string base_cwd() {
  std::error_code ec;
  const auto exe = std::filesystem::read_symlink("/proc/self/exe", ec);
  if (!ec) {
    const auto root = exe.parent_path().parent_path().parent_path().parent_path();
    if (std::filesystem::exists(root / "providers.json", ec)) return root.string();
  }
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') { auto canonical = std::filesystem::path(pwd).lexically_normal(); if (!ec) return canonical.string(); auto absolute = std::filesystem::absolute(pwd, ec); if (!ec) return absolute.string(); }
  return std::filesystem::current_path(ec).string();
}
[[nodiscard]] const Json& catalog() {
  static const Json value = []() -> Json {
    std::ifstream input(base_cwd() + "/providers.json", std::ios::binary);
    if (!input) return Json::array();
    const std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    try { Json parsed = cppan::parse(content); return parsed.is_array() ? parsed : Json::array(); } catch (...) { return Json::array(); }
  }();
  return value;
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string normalized_endpoint(std::string_view base) {
  if (base.ends_with("/v1/")) return std::string(base.substr(0, base.size() - 4));
  if (base.ends_with("/v1")) return std::string(base.substr(0, base.size() - 3));
  if (base.ends_with("/")) return std::string(base.substr(0, base.size() - 1));
  return std::string(base);
}
[[nodiscard]] bool provider_defaults_truthy(const Json* api, const Json* base_url) {
  if (api == nullptr || !api->is_string()) return false;
  const std::string api_name = api->as_string();
  const char* protocol = nullptr;
  if (api_name == "openai-responses") protocol = "responses";
  else if (api_name == "anthropic-messages") protocol = "anthropic";
  else return false;
  if (base_url == nullptr || !base_url->is_string()) return false;
  const std::string base = normalized_endpoint(base_url->as_string());
  for (const Json& row : catalog().as_array()) {
    if (!row.is_object()) continue;
    const Json* row_api = row.find("api"); const Json* row_base = row.find("baseUrl");
    if (row_api == nullptr || !row_api->is_string() || row_api->as_string() != api_name) continue;
    if (row_base == nullptr || !row_base->is_string() || row_base->as_string() != base) continue;
    if (truthy(row.find(protocol))) return true;
  }
  return false;
}
[[nodiscard]] Json field_or_undefined(const Json* value) { return value != nullptr ? *value : opaque_undefined(); }
[[nodiscard]] Json field_or_empty(const Json* value) { return (value == nullptr || value->is_null()) ? Json::string("") : *value; }
[[nodiscard]] const Json* object_field(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] std::string join_keywords(const Json* keywords) {
  if (keywords == nullptr || !keywords->is_array()) return "";
  std::string out;
  for (const Json& item : keywords->as_array()) {
    if (!out.empty()) out += " ";
    if (item.is_string()) out += item.as_string();
  }
  return out;
}
[[nodiscard]] std::string strip_scheme(std::string_view url) {
  if (url.empty()) return "";
  if (!(url[0] >= 'a' && url[0] <= 'z')) return std::string(url);
  std::size_t i = 1;
  while (i < url.size() && ((url[i] >= 'a' && url[i] <= 'z') || (url[i] >= 'A' && url[i] <= 'Z') || (url[i] >= '0' && url[i] <= '9') || url[i] == '+' || url[i] == '.' || url[i] == '-')) ++i;
  if (i + 2 < url.size() && url[i] == ':' && url[i + 1] == '/' && url[i + 2] == '/') return std::string(url.substr(i + 3));
  return std::string(url);
}
[[nodiscard]] bool same_primitive(const Json& left, const Json& right) {
  if (left.is_null() && right.is_null()) return true;
  if (left.is_string() && right.is_string()) return left.as_string() == right.as_string();
  if (left.is_number() && right.is_number()) return left.as_number() == right.as_number();
  if (left.is_bool() && right.is_bool()) return left.as_bool() == right.as_bool();
  return false;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> mergeProviderDirectory(const cppan::Json& presets, const cppan::Json& directory) {
  if (presets.is_null()) return cppan::unexpected(type_error("presets is not iterable"));
  if (!presets.is_array()) return cppan::unexpected(type_error("presets is not iterable"));
  if (directory.is_null()) return cppan::unexpected(type_error("directory is not iterable"));
  if (!directory.is_array()) return cppan::unexpected(type_error("directory is not iterable"));
  std::vector<std::string> keys;
  std::vector<const Json*> values;
  for (const Json& entry : directory.as_array()) {
    const Json* declared = entry.is_object() ? entry.find("declared") : nullptr;
    if (declared != nullptr && declared->is_bool() && declared->as_bool()) continue;
    const Json* provider = object_field(entry, "provider");
    const std::string id = provider != nullptr && provider->is_string() ? provider->as_string() : "";
    auto found = std::find(keys.begin(), keys.end(), id);
    if (found == keys.end()) { keys.push_back(id); values.push_back(&entry); }
    else values[static_cast<std::size_t>(found - keys.begin())] = &entry;
  }
  std::vector<std::string> seen;
  Json::Array merged;
  for (const Json& preset : presets.as_array()) {
    const Json* id_field = object_field(preset, "id");
    const std::string id = id_field != nullptr && id_field->is_string() ? id_field->as_string() : "";
    seen.push_back(id);
    const auto found = std::find(keys.begin(), keys.end(), id);
    if (found == keys.end()) { merged.push_back(js_numbers(preset)); continue; }
    const Json& entry = *values[static_cast<std::size_t>(found - keys.begin())];
    const Json* api = object_field(preset, "api");
    const Json* base_field = object_field(preset, "baseUrl");
    const Json* entry_base = object_field(entry, "defaultBaseURL");
    Json effective_base;
    if (provider_defaults_truthy(api, base_field)) effective_base = field_or_undefined(base_field);
    else if (entry_base != nullptr && !entry_base->is_null()) effective_base = *entry_base;
    else effective_base = field_or_undefined(base_field);
    const Json* native = object_field(entry, "nativeAuth");
    const Json* env = native != nullptr && native->is_object() ? native->find("env") : nullptr;
    const Json* env0 = env != nullptr && env->is_array() && !env->as_array().empty() ? &env->as_array()[0] : nullptr;
    Json effective_key;
    if (env0 != nullptr && !env0->is_null()) effective_key = *env0;
    else effective_key = field_or_undefined(object_field(preset, "apiKeyEnv"));
    Json::Object fields;
    for (const auto& [name, item] : preset.as_object()) {
      if (name == "baseUrl") fields.emplace_back(name, effective_base);
      else if (name == "apiKeyEnv") fields.emplace_back(name, effective_key);
      else fields.emplace_back(name, js_numbers(item));
    }
    if (preset.is_object() && preset.find("baseUrl") == nullptr) fields.emplace_back("baseUrl", effective_base);
    if (preset.is_object() && preset.find("apiKeyEnv") == nullptr) fields.emplace_back("apiKeyEnv", effective_key);
    merged.push_back(Json::object(std::move(fields)));
  }
  for (std::size_t i = 0; i < keys.size(); ++i) {
    if (std::find(seen.begin(), seen.end(), keys[i]) != seen.end()) continue;
    const Json& entry = *values[i];
    const std::string provider = keys[i];
    const Json* display = object_field(entry, "displayName");
    const std::string label = display != nullptr && display->is_string() && !display->as_string().empty() ? display->as_string() : provider;
    const Json* entry_base = object_field(entry, "defaultBaseURL");
    const Json base_val = (entry_base == nullptr || entry_base->is_null()) ? Json::string("") : *entry_base;
    const Json* native = object_field(entry, "nativeAuth");
    const Json* env = native != nullptr && native->is_object() ? native->find("env") : nullptr;
    const Json* env0 = env != nullptr && env->is_array() && !env->as_array().empty() ? &env->as_array()[0] : nullptr;
    const Json key_val = (env0 == nullptr || env0->is_null()) ? Json::string("") : *env0;
    merged.push_back(Json::object({{"id", Json::string(provider)}, {"label", Json::string(label)}, {"baseUrl", base_val}, {"api", Json::string("")}, {"apiKeyEnv", key_val}, {"keywords", Json::array()}}));
  }
  return Json::array(std::move(merged));
}
[[nodiscard]] cppan::Result<cppan::Json> selectPresetModel(const cppan::Json& preset, const cppan::Json& advertised) {
  if (preset.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'defaultModel')"));
  const Json* default_model = object_field(preset, "defaultModel");
  if (default_model != nullptr) {
    if (advertised.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'includes')"));
    if (!advertised.is_array()) {
      if (!advertised.is_string()) return cppan::unexpected(type_error("advertised.includes is not a function"));
      if (default_model->is_string() && advertised.as_string().find(default_model->as_string()) != std::string::npos) return js_numbers(*default_model);
    } else {
      for (const Json& item : advertised.as_array()) if (same_primitive(item, *default_model)) return js_numbers(*default_model);
    }
  }
  if (advertised.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  if (advertised.is_array()) {
    if (!advertised.as_array().empty()) return js_numbers(advertised.as_array()[0]);
  } else if (advertised.is_string() && !advertised.as_string().empty()) {
    return Json::string(advertised.as_string().substr(0, 1));
  }
  return default_model != nullptr ? js_numbers(*default_model) : opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> searchProviderPresets(std::string_view query, const cppan::Json& presets) {
  bool blank = true;
  for (const char ch : query) if (!(ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v')) { blank = false; break; }
  if (blank) return js_numbers(presets);
  const auto prepared = prepare_query(query);
  if (!prepared.has_value()) return js_numbers(presets);
  if (presets.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'entries')"));
  if (!presets.is_array()) return cppan::unexpected(type_error("items.entries is not a function or its return value is not iterable"));
  if (presets.as_array().empty()) return Json::array();
  const auto ranked = rank_indices(presets, *prepared, [](const Json& preset) -> cppan::Result<std::vector<Field>> {
    if (preset.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'baseUrl')"));
    const Json* base_url = object_field(preset, "baseUrl");
    if (base_url == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'replace')"));
    if (base_url->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'replace')"));
    if (!base_url->is_string()) return cppan::unexpected(type_error("preset.baseUrl.replace is not a function"));
    std::vector<Field> out;
    out.push_back(Field{field_or_undefined(object_field(preset, "id")), 0.0});
    out.push_back(Field{field_or_undefined(object_field(preset, "label")), 10.0});
    out.push_back(Field{Json::string(join_keywords(object_field(preset, "keywords"))), 30.0});
    out.push_back(Field{field_or_empty(object_field(preset, "group")), 40.0});
    out.push_back(Field{field_or_empty(object_field(preset, "defaultModel")), 60.0});
    out.push_back(Field{Json::string(strip_scheme(base_url->as_string())), 90.0});
    out.push_back(Field{field_or_undefined(object_field(preset, "apiKeyEnv")), 110.0});
    out.push_back(Field{field_or_empty(object_field(preset, "category")), 130.0});
    return out;
  });
  if (!ranked.has_value()) return cppan::unexpected(ranked.error());
  Json::Array result; for (const RankedEntry& entry : *ranked) result.push_back(js_numbers(presets.as_array()[entry.index]));
  return Json::array(std::move(result));
}
}  // namespace provider_presets
