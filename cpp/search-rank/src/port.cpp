// Port of src.terminal.core.search-rank (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module search_rank;
namespace search_rank {
namespace {
using cppan::Json;
using U = std::u32string;
constexpr double ALPHANUMERIC_SWAP_PENALTY = 5.0;
constexpr double COMPACT_PHRASE_BONUS = 1200.0;
constexpr double PHRASE_BONUS = 1000.0;
constexpr double EXACT_BONUS = 600.0;
constexpr double PREFIX_BONUS = 300.0;
constexpr double COMBINED_PENALTY = 60.0;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool is_undefined_marker(const Json& v) {
  if (!v.is_object()) return false;
  const Json* op = v.find("$opaque");
  return op != nullptr && op->is_string() && op->as_string() == "undefined";
}
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 || cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] bool is_word_cp(std::uint32_t cp) {
  if ((cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z') || (cp >= '0' && cp <= '9')) return true;
  if (cp < 0x80) return false;
  if (cp <= 0x9F || is_ws_cp(cp)) return false;
  if (cp >= 0x2000 && cp <= 0x206F) return false;
  if (cp >= 0x2190 && cp <= 0x2BFF) return false;
  if (cp >= 0x3000 && cp <= 0x303F) return false;
  if (cp >= 0xFE00 && cp <= 0xFE6F) return false;
  if ((cp >= 0xFF00 && cp <= 0xFF0F) || (cp >= 0xFF1A && cp <= 0xFF20) || (cp >= 0xFF3B && cp <= 0xFF40) || (cp >= 0xFF5B && cp <= 0xFF65)) return false;
  if (cp >= 0x1F000 && cp <= 0x1FAFF) return false;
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
[[nodiscard]] std::string u32_to_utf8(char32_t cp) {
  std::string out; if (cp < 0x80) out.push_back(static_cast<char>(cp));
  else if (cp < 0x800) { out.push_back(static_cast<char>(0xC0 | (cp >> 6))); out.push_back(static_cast<char>(0x80 | (cp & 0x3F))); }
  else if (cp < 0x10000) { out.push_back(static_cast<char>(0xE0 | (cp >> 12))); out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F))); out.push_back(static_cast<char>(0x80 | (cp & 0x3F))); }
  else { out.push_back(static_cast<char>(0xF0 | (cp >> 18))); out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F))); out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F))); out.push_back(static_cast<char>(0x80 | (cp & 0x3F))); }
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
    if ((ascii_upper(input[i]) && ascii_upper(input[i + 1]) && i + 2 < input.size() && ascii_lower(input[i + 2])) ||
        ((ascii_lower(input[i]) || ascii_digit(input[i])) && ascii_upper(input[i + 1]))) spaced.push_back(U' ');
  }
  U out;
  bool pending_space = false;
  for (char32_t cp : spaced) {
    cp = lower_cp(cp);
    if (is_word_cp(cp)) { if (pending_space && !out.empty()) out.push_back(U' '); pending_space = false; out.push_back(cp); }
    else pending_space = true;
  }
  while (!out.empty() && out.back() == U' ') out.pop_back();
  return out;
}
[[nodiscard]] std::vector<U> split_tokens(const U& normalized) {
  std::vector<U> tokens; std::size_t start = 0;
  for (std::size_t i = 0; i <= normalized.size(); ++i) {
    if (i == normalized.size() || normalized[i] == U' ') { if (i > start) tokens.push_back(normalized.substr(start, i - start)); start = i + 1; }
  }
  return tokens;
}
[[nodiscard]] U remove_spaces(const U& text) { U out; for (char32_t cp : text) if (cp != U' ') out.push_back(cp); return out; }
[[nodiscard]] bool starts_with_u(const U& text, const U& prefix) {
  return text.size() >= prefix.size() && text.compare(0, prefix.size(), prefix) == 0;
}
[[nodiscard]] bool contains_u(const std::vector<std::size_t>& values, std::size_t value) {
  return std::find(values.begin(), values.end(), value) != values.end();
}
struct Word { U text; std::size_t index = 0; std::size_t ordinal = 0; };
struct SearchIndex { U normalized; U compact; std::vector<std::size_t> starts; std::vector<Word> words; };
[[nodiscard]] SearchIndex build_index(std::string_view text) {
  SearchIndex index;
  index.normalized = make_normalized(text);
  if (index.normalized.empty()) return index;
  const auto tokens = split_tokens(index.normalized);
  std::size_t position = 0, compact_position = 0, ordinal = 0;
  for (const U& token : tokens) {
    index.starts.push_back(compact_position);
    index.words.push_back(Word{token, position, ordinal});
    position += token.size() + 1;
    compact_position += token.size();
    ++ordinal;
  }
  index.compact = remove_spaces(index.normalized);
  return index;
}
[[nodiscard]] double with_position(double score, std::size_t index) { return score + static_cast<double>(index) * 0.01; }
struct Match { bool matches = false; double score = 0.0; };
struct CharMatch { bool matches = false; double score = 0.0; std::size_t span = 0; };
[[nodiscard]] CharMatch score_characters(const U& query, const U& text) {
  if (query.empty()) return CharMatch{true, 0.0, 0};
  if (query.size() > text.size()) return CharMatch{};
  std::size_t query_index = 0;
  double score = 0.0;
  long long first = -1, last = -1, consecutive = 0;
  for (std::size_t i = 0; i < text.size() && query_index < query.size(); ++i) {
    if (text[i] != query[query_index]) continue;
    if (first < 0) first = static_cast<long long>(i);
    if (last == static_cast<long long>(i) - 1) { ++consecutive; score -= static_cast<double>(consecutive) * 5.0; }
    else { consecutive = 0; if (last >= 0) score += static_cast<double>(static_cast<long long>(i) - last - 1) * 2.0; }
    score += static_cast<double>(i) * 0.1;
    last = static_cast<long long>(i);
    ++query_index;
  }
  if (query_index < query.size()) return CharMatch{};
  return CharMatch{true, score, static_cast<std::size_t>(last - first + 1)};
}
[[nodiscard]] std::optional<Match> score_token_against_word(const U& token, const Word& word) {
  if (word.text == token) return Match{true, with_position(-200.0, word.index)};
  if (starts_with_u(word.text, token)) return Match{true, with_position(-170.0 + static_cast<double>(word.text.size() - token.size()) * 0.5, word.index)};
  if (starts_with_u(token, word.text) && token.size() - word.text.size() <= 2)
    return Match{true, with_position(-150.0 + static_cast<double>(token.size() - word.text.size()), word.index)};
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
  std::size_t query_index = 0;
  long long first_ordinal = -1, last_ordinal = -1;
  std::size_t first_index = 0;
  for (const Word& word : index.words) {
    if (word.text.empty() || word.text[0] != token[query_index]) continue;
    if (first_ordinal < 0) { first_ordinal = static_cast<long long>(word.ordinal); first_index = word.index; }
    last_ordinal = static_cast<long long>(word.ordinal);
    ++query_index;
    if (query_index == token.size()) break;
  }
  if (query_index < token.size() || first_ordinal < 0 || last_ordinal < 0) return std::nullopt;
  const long long span = last_ordinal - first_ordinal + 1;
  if (span > static_cast<long long>(token.size()) + 2) return std::nullopt;
  return Match{true, with_position(-30.0 + static_cast<double>(span) * 4.0 - static_cast<double>(token.size()) * 2.0, first_index)};
}
[[nodiscard]] bool boundary_phrase(const U& normalized, std::size_t index, std::size_t length) {
  const bool before = index == 0 || normalized[index - 1] == U' ';
  const std::size_t after_index = index + length;
  const bool after = after_index == normalized.size() || normalized[after_index] == U' ';
  return before && after;
}
[[nodiscard]] long long word_boundary_phrase(const U& normalized, const U& phrase) {
  if (phrase.empty()) return -1;
  const std::size_t first = normalized.find(phrase);
  if (first == U::npos) return -1;
  if (boundary_phrase(normalized, first, phrase.size())) return static_cast<long long>(first);
  if (first == 0 || normalized[first - 1] == U' ') return -1;
  if (phrase.size() < 3) return -1;
  for (std::size_t at = normalized.find(phrase, first + 1); at != U::npos; at = normalized.find(phrase, at + 1)) {
    if (boundary_phrase(normalized, at, phrase.size())) return static_cast<long long>(at);
  }
  return -1;
}
[[nodiscard]] long long compact_word_start(const SearchIndex& index, const U& needle) {
  if (needle.empty()) return -1;
  const std::size_t first = index.compact.find(needle);
  if (first == U::npos) return -1;
  if (contains_u(index.starts, first)) return static_cast<long long>(first);
  if (needle.size() < 3) return -1;
  for (std::size_t at = index.compact.find(needle, first + 1); at != U::npos; at = index.compact.find(needle, at + 1)) {
    if (contains_u(index.starts, at)) return static_cast<long long>(at);
  }
  return -1;
}
[[nodiscard]] Match score_token_direct(const U& token, const SearchIndex& index) {
  if (token.empty()) return Match{true, 0.0};
  std::optional<Match> best;
  const long long compact_index = compact_word_start(index, token);
  if (compact_index >= 0) best = Match{true, with_position(-140.0, static_cast<std::size_t>(compact_index))};
  for (const Word& word : index.words) {
    const auto match = score_token_against_word(token, word);
    if (match.has_value() && (!best.has_value() || match->score < best->score)) best = match;
  }
  const auto acronym = score_acronym(token, index);
  if (acronym.has_value() && (!best.has_value() || acronym->score < best->score)) best = acronym;
  return best.has_value() ? *best : Match{};
}
[[nodiscard]] std::vector<U> swap_variants(const U& token) {
  std::vector<U> variants;
  for (std::size_t i = 0; i + 1 < token.size(); ++i) {
    const bool swap = (ascii_lower(token[i]) && ascii_digit(token[i + 1])) || (ascii_digit(token[i]) && ascii_lower(token[i + 1]));
    if (!swap) continue;
    U variant = token;
    std::swap(variant[i], variant[i + 1]);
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
    const double score = match.score + ALPHANUMERIC_SWAP_PENALTY;
    if (!best.matches || score < best.score) { best.matches = true; best.score = score; }
  }
  return best;
}
struct PreparedQuery { U normalized; std::vector<U> tokens; std::vector<std::vector<U>> swaps; U compact; };
[[nodiscard]] std::optional<PreparedQuery> prepare_query(std::string_view raw) {
  PreparedQuery pq;
  pq.normalized = make_normalized(raw);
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
  if (phrase_index >= 0) { total -= PHRASE_BONUS; total += static_cast<double>(phrase_index) * 0.01; }
  const long long compact_index = compact_word_start(index, pq.compact);
  if (compact_index >= 0) { total -= COMPACT_PHRASE_BONUS; total += static_cast<double>(compact_index) * 0.01; }
  for (std::size_t i = 0; i < pq.tokens.size(); ++i) {
    const Match match = score_token(pq.tokens[i], pq.swaps[i], index);
    if (!match.matches) return Match{};
    total += match.score;
  }
  return Match{true, total};
}
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
[[nodiscard]] std::string js_text(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) { char buf[64]; std::snprintf(buf, sizeof(buf), "%.15g", value->as_number()); return buf; }
  if (value->is_array()) { std::string out; bool first = true; for (const Json& item : value->as_array()) { if (!first) out += ","; first = false; out += js_text(&item); } return out; }
  return "[object Object]";
}
[[nodiscard]] cppan::Result<Json> model_fields_json(const Json& choice) {
  if (choice.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
  const auto field = [&](const char* key) -> const Json* { return choice.is_object() ? choice.find(key) : nullptr; };
  const Json* provider = field("provider");
  const Json* model = field("model");
  const Json* model_name = field("modelName");
  const Json* description = field("description");
  const auto direct = [](const Json* value) -> Json { return value != nullptr ? *value : opaque_undefined(); };
  const Json description_value = (description == nullptr || description->is_null()) ? Json::string("") : *description;
  Json::Array out;
  out.push_back(Json::object({{"text", Json::string(js_text(provider) + "/" + js_text(model))}, {"penalty", Json::real(0.0)}}));
  out.push_back(Json::object({{"text", direct(model)}, {"penalty", Json::real(60.0)}}));
  out.push_back(Json::object({{"text", direct(provider)}, {"penalty", Json::real(80.0)}}));
  out.push_back(Json::object({{"text", direct(model_name)}, {"penalty", Json::real(1200.0)}}));
  out.push_back(Json::object({{"text", description_value}, {"penalty", Json::real(1600.0)}}));
  return Json::array(std::move(out));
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
  for (char32_t cp : haystack) {
    if (cp != needle[matched]) continue;
    ++matched;
    if (matched == needle.size()) return true;
  }
  return false;
}
using FieldBuilder = std::function<cppan::Result<std::vector<Field>>(const Json&)>;
struct RankedEntry { std::size_t index = 0; double score = 0.0; };
[[nodiscard]] cppan::Result<std::vector<RankedEntry>> rank_indices(const Json& items, const PreparedQuery& pq, const FieldBuilder& builder) {
  std::vector<RankedEntry> ranked;
  const Json::Array& list = items.as_array();
  for (std::size_t index = 0; index < list.size(); ++index) {
    const Json& item = list[index];
    const auto built = builder(item);
    if (!built.has_value()) return cppan::unexpected(built.error());
    std::vector<Field> candidates; for (const Field& field : *built) if (!(field.text.is_string() && field.text.as_string().empty())) candidates.push_back(field);
    if (candidates.empty()) continue;
    std::vector<U> compacts;
    for (const Field& field : candidates) { const auto compact = compact_field_text(field.text); if (!compact.has_value()) return cppan::unexpected(compact.error()); compacts.push_back(*compact); }
    bool every = true;
    for (const U& token : pq.tokens) { bool found = false; for (const U& compact : compacts) if (is_subsequence(token, compact)) { found = true; break; } if (!found) { every = false; break; } }
    if (!every) continue;
    std::optional<double> best;
    for (std::size_t field_index = 0; field_index < candidates.size(); ++field_index) {
      const Match match = fuzzy_match_prepared(pq, candidates[field_index].text.as_string());
      if (!match.matches) continue;
      double score = match.score + candidates[field_index].penalty;
      if (compacts[field_index] == pq.compact) { score -= EXACT_BONUS; } else if (starts_with_u(compacts[field_index], pq.compact)) { score -= PREFIX_BONUS; }
      if (!best.has_value() || score < *best) best = score;
    }
    if (candidates.size() > 1) {
      std::string combined; for (const Field& field : candidates) { if (!combined.empty()) combined += " "; combined += field.text.as_string(); }
      const Match combined_match = fuzzy_match_prepared(pq, combined);
      if (combined_match.matches) { const double score = combined_match.score + COMBINED_PENALTY; if (!best.has_value() || score < *best) best = score; }
    }
    if (best.has_value()) ranked.push_back(RankedEntry{index, *best});
  }
  std::sort(ranked.begin(), ranked.end(), [](const RankedEntry& l, const RankedEntry& r) { return l.score < r.score || (l.score == r.score && l.index < r.index); });
  return ranked;
}
[[nodiscard]] cppan::Result<std::vector<std::size_t>> ranked_positions(const Json& items, const PreparedQuery& pq, const FieldBuilder& builder) {
  const auto ranked = rank_indices(items, pq, builder);
  if (!ranked.has_value()) return cppan::unexpected(ranked.error());
  std::vector<std::size_t> out; for (const RankedEntry& entry : *ranked) out.push_back(entry.index); return out;
}
[[nodiscard]] cppan::Result<Json> spread_items(const Json& items) {
  if (items.is_array()) {
    Json::Array out; for (const Json& item : items.as_array()) out.push_back(js_numbers(item)); return Json::array(std::move(out));
  }
  if (items.is_string()) {
    Json::Array out; for (char32_t cp : utf8_to_u32(items.as_string())) out.push_back(Json::string(u32_to_utf8(cp))); return Json::array(std::move(out));
  }
  return cppan::unexpected(type_error("items is not iterable"));
}
[[nodiscard]] cppan::Result<Json> rank_with_builder(const Json& items, std::string_view query, const FieldBuilder& builder) {
  const auto prepared = prepare_query(query);
  if (!prepared.has_value()) return spread_items(items);
  if (items.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'entries')"));
  if (!items.is_array()) return cppan::unexpected(type_error("items.entries is not a function or its return value is not iterable"));
  if (items.as_array().empty()) return Json::array();
  const auto positions = ranked_positions(items, *prepared, builder);
  if (!positions.has_value()) return cppan::unexpected(positions.error());
  Json::Array out; for (std::size_t index : *positions) out.push_back(js_numbers(items.as_array()[index])); return Json::array(std::move(out));
}
[[nodiscard]] FieldBuilder model_fields_builder() {
  return [](const Json& item) -> cppan::Result<std::vector<Field>> {
    const auto fields = model_fields_json(item);
    if (!fields.has_value()) return cppan::unexpected(fields.error());
    std::vector<Field> out;
    for (const Json& field : fields->as_array()) {
      const Json* text = field.find("text"); const Json* penalty = field.find("penalty");
      out.push_back(Field{text != nullptr ? *text : Json::null(), penalty != nullptr && penalty->is_number() ? penalty->as_number() : 0.0});
    }
    return out;
  };
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> rankSearch(const cppan::Json& items, std::string_view query, const cppan::Json& fields) {
  (void)fields; const auto prepared = prepare_query(query);
  if (!prepared.has_value()) return spread_items(items);
  if (items.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'entries')"));
  if (!items.is_array()) return cppan::unexpected(type_error("items.entries is not a function or its return value is not iterable"));
  if (items.as_array().empty()) { return Json::array(); } return cppan::unexpected(type_error("fields is not a function"));
}
[[nodiscard]] cppan::Result<cppan::Json> modelSearchFields(const cppan::Json& choice) { return model_fields_json(choice); }
[[nodiscard]] cppan::Result<cppan::Json> rankModelChoices(const cppan::Json& choices, std::string_view query) { return rank_with_builder(choices, query, model_fields_builder()); }
[[nodiscard]] cppan::Result<std::vector<std::string>> rankModelIds(const cppan::Json& models, std::string_view query) {
  const auto prepared = prepare_query(query);
  if (!prepared.has_value()) {
    if (models.is_null() || !models.is_array()) return cppan::unexpected(type_error("items is not iterable"));
    std::vector<std::string> out; for (const Json& model : models.as_array()) if (model.is_string()) out.push_back(model.as_string()); return out;
  }
  if (models.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'entries')"));
  if (!models.is_array()) return cppan::unexpected(type_error("items.entries is not a function or its return value is not iterable"));
  if (models.as_array().empty()) return std::vector<std::string>{};
  const auto positions = ranked_positions(models, *prepared, [](const Json& item) -> cppan::Result<std::vector<Field>> { return std::vector<Field>{Field{item, 0.0}}; });
  if (!positions.has_value()) return cppan::unexpected(positions.error());
  std::vector<std::string> out;
  for (std::size_t index : *positions) {
    const Json& item = models.as_array()[index];
    if (!item.is_string()) { return cppan::unexpected(type_error("model is not a string")); } out.push_back(item.as_string());
  }
  return out;
}
[[nodiscard]] const cppan::Json& empty_rank_array() { static const cppan::Json value = cppan::Json::array(); return value; }
[[nodiscard]] const std::vector<std::string>& empty_rank_ids() { static const std::vector<std::string> value; return value; }
[[nodiscard]] const cppan::Json* rankSearchFast(const cppan::Json& items, std::string_view query, const cppan::Json& fields) { if (query.empty() && items.is_array() && items.as_array().empty()) return &empty_rank_array(); static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = rankSearch(items, query, fields); if (!built.has_value()) throw built.error(); storage = *built; return &storage; }
[[nodiscard]] ModelSearchFieldsFast modelSearchFieldsFast(const cppan::Json& choice) { if (choice.is_null()) throw type_error("Cannot read properties of null (reading 'provider')"); const cppan::Json* provider = choice.is_object() ? choice.find("provider") : nullptr; const cppan::Json* model = choice.is_object() ? choice.find("model") : nullptr; const cppan::Json* model_name = choice.is_object() ? choice.find("modelName") : nullptr; const cppan::Json* description = choice.is_object() ? choice.find("description") : nullptr; const cppan::Json* description_value = (description == nullptr || description->is_null()) ? nullptr : description; static thread_local std::string storage; storage.clear(); storage.reserve(32); const auto append_text = [&](const cppan::Json* value) { const std::string text = js_text(value); storage.append(text); }; append_text(provider); storage.push_back('/'); append_text(model); return ModelSearchFieldsFast{provider, model, model_name, description_value, storage}; }
[[nodiscard]] const cppan::Json* rankModelChoicesFast(const cppan::Json& choices, std::string_view query) { if (choices.is_array() && choices.as_array().empty()) return &empty_rank_array(); static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = rankModelChoices(choices, query); if (!built.has_value()) throw built.error(); storage = *built; return &storage; }
[[nodiscard]] const std::vector<std::string>* rankModelIdsFast(const cppan::Json& models, std::string_view query) { if (models.is_array() && models.as_array().empty()) return &empty_rank_ids(); static thread_local std::vector<std::string> storage; const cppan::Result<std::vector<std::string>> built = rankModelIds(models, query); if (!built.has_value()) throw built.error(); storage = *built; return &storage; }
}  // namespace search_rank
