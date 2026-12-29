// Port of src.shared.diff.lines (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module lines;
namespace lines {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] std::vector<std::string_view> tokenize(std::string_view value) {
  std::vector<std::string_view> tokens;
  std::size_t start = 0, index = 0;
  while (index < value.size()) {
    if (value[index] == '\n') {
      ++index;
      tokens.push_back(value.substr(start, index - start));
      start = index;
    } else if (value[index] == '\r' && index + 1 < value.size() && value[index + 1] == '\n') {
      index += 2;
      tokens.push_back(value.substr(start, index - start));
      start = index;
    } else {
      ++index;
    }
  }
  if (start < value.size()) tokens.push_back(value.substr(start));
  return tokens;
}
struct Path { long long old_pos = -1; std::optional<std::size_t> last; };
struct Component { long long count = 1; bool added = false; bool removed = false; std::optional<std::size_t> prev; };
[[nodiscard]] std::optional<std::size_t> add_component(std::vector<Component>& components,
                                                       std::optional<std::size_t> previous,
                                                       bool added, bool removed) {
  if (previous.has_value()) {
    const Component last = components[*previous];
    if (last.added == added && last.removed == removed) {
      components.push_back(Component{last.count + 1, added, removed, last.prev});
      return components.size() - 1;
    }
  }
  components.push_back(Component{1, added, removed, previous});
  return components.size() - 1;
}
[[nodiscard]] Path add_to_path(std::vector<Component>& components, Path path, bool added, bool removed,
                               long long increment) {
  const auto last = add_component(components, path.last, added, removed);
  return Path{path.old_pos + increment, last};
}
[[nodiscard]] long long extract_common(std::vector<Component>& components, Path& path,
                                       const std::vector<std::string_view>& old_tokens,
                                       const std::vector<std::string_view>& new_tokens,
                                       long long diagonal) {
  const long long old_len = static_cast<long long>(old_tokens.size());
  const long long new_len = static_cast<long long>(new_tokens.size());
  long long old_pos = path.old_pos;
  long long new_pos = old_pos - diagonal;
  long long common = 0;
  while (new_pos + 1 < new_len && old_pos + 1 < old_len &&
         old_tokens[static_cast<std::size_t>(old_pos + 1)] ==
             new_tokens[static_cast<std::size_t>(new_pos + 1)]) {
    ++new_pos;
    ++old_pos;
    ++common;
  }
  if (common > 0) {
    const std::optional<std::size_t> previous = path.last;
    components.push_back(Component{common, false, false, previous});
    path.last = components.size() - 1;
  }
  path.old_pos = old_pos;
  return new_pos;
}
[[nodiscard]] std::string join_tokens(const std::vector<std::string_view>& tokens, long long start,
                                      long long count) {
  std::string value;
  for (long long offset = 0; offset < count; ++offset) {
    const long long index = start + offset;
    if (index < 0 || static_cast<std::size_t>(index) >= tokens.size()) break;
    value += tokens[static_cast<std::size_t>(index)];
  }
  return value;
}
[[nodiscard]] Json build_runs(const std::vector<Component>& components, std::optional<std::size_t> last,
                              const std::vector<std::string_view>& old_tokens,
                              const std::vector<std::string_view>& new_tokens) {
  std::vector<std::size_t> chain;
  std::optional<std::size_t> current = last;
  while (current.has_value()) {
    chain.push_back(*current);
    current = components[*current].prev;
  }
  std::reverse(chain.begin(), chain.end());
  long long new_pos = 0, old_pos = 0;
  Json::Array runs;
  for (const std::size_t index : chain) {
    const Component component = components[index];
    if (!component.removed) {
      const std::string value = join_tokens(new_tokens, new_pos, component.count);
      new_pos += component.count;
      if (!component.added) old_pos += component.count;
      runs.push_back(Json::object({{"op", Json::string(component.added ? "added" : "equal")},
                                   {"value", Json::string(value)}}));
    } else {
      const std::string value = join_tokens(old_tokens, old_pos, component.count);
      old_pos += component.count;
      runs.push_back(Json::object({{"op", Json::string("removed")}, {"value", Json::string(value)}}));
    }
  }
  return Json::array(std::move(runs));
}
[[nodiscard]] double max_edit_budget(const Json& value, double total) {
  if (value.is_null()) return total;
  if (value.is_number()) {
    const double number = value.as_number();
    if (std::isnan(number)) return number;
    return std::min(total, number);
  }
  if (value.is_bool()) return std::min(total, value.as_bool() ? 1.0 : 0.0);
  return total;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> diffLineRuns(std::string_view oldText, std::string_view newText,
                                                     const cppan::Json& maxEditLength) {
  const std::vector<std::string_view> old_tokens = tokenize(oldText);
  const std::vector<std::string_view> new_tokens = tokenize(newText);
  const long long old_len = static_cast<long long>(old_tokens.size());
  const long long new_len = static_cast<long long>(new_tokens.size());
  const long long total = old_len + new_len;
  const double max_edit_length = max_edit_budget(maxEditLength, static_cast<double>(total));
  std::vector<Component> components;
  const long long capacity = std::max(total + 1, 0LL);
  const long long offset = capacity + 1;
  const long long best_len = capacity * 2 + 3;
  std::vector<std::optional<Path>> best(static_cast<std::size_t>(best_len));
  const auto index = [&](long long diagonal) -> std::optional<std::size_t> {
    const long long shifted = diagonal + offset;
    if (shifted < 0 || shifted >= best_len) return std::nullopt;
    return static_cast<std::size_t>(shifted);
  };
  Path seed{-1, std::nullopt};
  long long new_pos = extract_common(components, seed, old_tokens, new_tokens, 0);
  best[*index(0)] = seed;
  if (seed.old_pos + 1 >= old_len && new_pos + 1 >= new_len) {
    return build_runs(components, seed.last, old_tokens, new_tokens);
  }
  long long min_diagonal = std::numeric_limits<long long>::min();
  long long max_diagonal = std::numeric_limits<long long>::max();
  double edit_length = 1.0;
  while (edit_length <= max_edit_length) {
    const long long depth = static_cast<long long>(edit_length);
    const long long start = std::max(min_diagonal, -depth);
    const long long end = std::min(max_diagonal, depth);
    for (long long diagonal = start; diagonal <= end; diagonal += 2) {
      const auto remove_slot = index(diagonal - 1);
      const auto add_slot = index(diagonal + 1);
      const std::optional<Path> remove_path = remove_slot ? best[*remove_slot] : std::nullopt;
      const std::optional<Path> add_path = add_slot ? best[*add_slot] : std::nullopt;
      if (remove_path.has_value() && remove_slot.has_value()) best[*remove_slot] = std::nullopt;
      bool can_add = false;
      if (add_path.has_value()) {
        const long long add_new_pos = add_path->old_pos - diagonal;
        can_add = 0 <= add_new_pos && add_new_pos < new_len;
      }
      const bool can_remove = remove_path.has_value() && remove_path->old_pos + 1 < old_len;
      if (!can_add && !can_remove) {
        if (const auto slot = index(diagonal); slot.has_value()) best[*slot] = std::nullopt;
        continue;
      }
      Path base_path;
      if (!can_remove || (can_add && remove_path.has_value() && add_path.has_value() &&
                          remove_path->old_pos < add_path->old_pos)) {
        base_path = add_to_path(components, *add_path, true, false, 0);
      } else {
        base_path = add_to_path(components, *remove_path, false, true, 1);
      }
      const long long common_new_pos = extract_common(components, base_path, old_tokens, new_tokens, diagonal);
      if (base_path.old_pos + 1 >= old_len && common_new_pos + 1 >= new_len) {
        return build_runs(components, base_path.last, old_tokens, new_tokens);
      }
      if (const auto slot = index(diagonal); slot.has_value()) best[*slot] = base_path;
      if (base_path.old_pos + 1 >= old_len) max_diagonal = std::min(max_diagonal, diagonal - 1);
      if (common_new_pos + 1 >= new_len) min_diagonal = std::max(min_diagonal, diagonal + 1);
    }
    edit_length += 1.0;
  }
  return opaque_undefined();
}
}  // namespace lines
