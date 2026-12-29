// Port of src.terminal.chat.git.commit-edits (ts) as a C++20 module implementation unit; targets C++23.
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
module commit_edits;
namespace commit_edits {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError commit_error(std::string message) { return cppan::PortError{"CommitError", std::move(message)}; }
[[nodiscard]] bool is_object(const Json& value) { return value.is_object(); }
[[nodiscard]] bool is_string(const Json* value) { return value != nullptr && value->is_string(); }
[[nodiscard]] bool strict_false(const Json* value) { return value != nullptr && value->is_bool() && !value->as_bool(); }
[[nodiscard]] bool is_absolute(const std::string& path) { return !path.empty() && path.front() == '/'; }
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
[[nodiscard]] bool mutation(const Json* value) {
  if (value == nullptr || !is_object(*value)) return false;
  const Json* path = value->find("path");
  const Json* before = value->find("before");
  const Json* after = value->find("after");
  if (!is_string(path) || !is_absolute(path->as_string())) return false;
  const bool before_ok = before != nullptr && (before->is_null() || before->is_string());
  const bool after_ok = after != nullptr && (after->is_null() || after->is_string());
  if (!before_ok || !after_ok) return false;
  if (before->is_null() && after->is_null()) return false;
  return true;
}
[[nodiscard]] bool string_or_null_equal(const Json* left, const Json* right) {
  if (left == nullptr || right == nullptr) return false;
  if (left->is_null() && right->is_null()) return true;
  if (left->is_string() && right->is_string()) return left->as_string() == right->as_string();
  return false;
}
[[nodiscard]] bool value_is_null(const Json* value) { return value == nullptr || value->is_null(); }

// --- line diff (same algorithm as the shared diffLineRuns port) ---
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
struct Run { char op; std::string value; };  // op: e equal, a added, r removed
[[nodiscard]] std::vector<Run> build_runs(const std::vector<Component>& components,
                                          std::optional<std::size_t> last,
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
  std::vector<Run> runs;
  for (const std::size_t index : chain) {
    const Component component = components[index];
    if (!component.removed) {
      std::string value = join_tokens(new_tokens, new_pos, component.count);
      new_pos += component.count;
      if (!component.added) old_pos += component.count;
      runs.push_back(Run{component.added ? 'a' : 'e', std::move(value)});
    } else {
      std::string value = join_tokens(old_tokens, old_pos, component.count);
      old_pos += component.count;
      runs.push_back(Run{'r', std::move(value)});
    }
  }
  return runs;
}
[[nodiscard]] std::optional<std::vector<Run>> diff_runs(std::string_view old_text, std::string_view new_text,
                                                        double max_edit_length) {
  const std::vector<std::string_view> old_tokens = tokenize(old_text);
  const std::vector<std::string_view> new_tokens = tokenize(new_text);
  const long long old_len = static_cast<long long>(old_tokens.size());
  const long long new_len = static_cast<long long>(new_tokens.size());
  const long long total = old_len + new_len;
  const double budget = std::min<double>(static_cast<double>(total), max_edit_length);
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
  while (edit_length <= budget) {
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
  return std::nullopt;
}

struct Hunk { std::size_t start = 0; std::size_t end = 0; std::string text; };
[[nodiscard]] std::optional<std::vector<Hunk>> hunks(std::string_view base, std::string_view to) {
  const auto changes = diff_runs(base, to, 4096.0);
  if (!changes.has_value()) return std::nullopt;
  std::vector<Hunk> result;
  std::size_t offset = 0;
  std::optional<std::size_t> pending;
  for (const Run& part : *changes) {
    if (part.op != 'e') {
      if (!pending.has_value()) {
        result.push_back(Hunk{offset, offset, ""});
        pending = result.size() - 1;
      }
      if (part.op == 'a') result[*pending].text += part.value;
      else result[*pending].end += part.value.size();
    } else {
      pending = std::nullopt;
    }
    if (part.op != 'a') offset += part.value.size();
  }
  return result;
}
[[nodiscard]] std::string slice(std::string_view text, std::size_t start, std::size_t end) {
  if (start >= text.size()) return "";
  const std::size_t clamped_end = std::min(end, text.size());
  if (clamped_end <= start) return "";
  return std::string(text.substr(start, clamped_end - start));
}
[[nodiscard]] bool ends_with(std::string_view text, std::string_view suffix) {
  return text.size() >= suffix.size() && text.substr(text.size() - suffix.size()) == suffix;
}
[[nodiscard]] bool starts_with(std::string_view text, std::string_view prefix) {
  return text.size() >= prefix.size() && text.substr(0, prefix.size()) == prefix;
}
[[nodiscard]] long long last_index_of(std::string_view text, char needle, long long position) {
  if (position < 0) position = 0;
  if (text.empty()) return -1;
  if (position >= static_cast<long long>(text.size())) position = static_cast<long long>(text.size()) - 1;
  for (long long index = position; index >= 0; --index) {
    if (text[static_cast<std::size_t>(index)] == needle) return index;
  }
  return -1;
}
[[nodiscard]] std::size_t index_of(std::string_view text, std::string_view needle, std::size_t from = 0) {
  return text.find(needle, from);
}
[[nodiscard]] bool ambiguous_gap(std::string_view base, const Hunk& hunk) {
  const std::string removed = slice(base, hunk.start, hunk.end);
  if (hunk.start > 0) {
    const long long previous_start = hunk.start == 1
      ? 0
      : last_index_of(base, '\n', static_cast<long long>(hunk.start) - 2) + 1;
    const std::string previous = slice(base, static_cast<std::size_t>(previous_start < 0 ? 0 : previous_start), hunk.start);
    if (removed == previous || hunk.text == previous || ends_with(removed, "\n" + previous) ||
        ends_with(hunk.text, "\n" + previous)) {
      return true;
    }
  }
  if (hunk.end < base.size()) {
    const std::size_t next = index_of(base, "\n", hunk.end);
    const std::size_t following_end = next == std::string_view::npos ? base.size() : next + 1;
    const std::string following = slice(base, hunk.end, following_end);
    if (starts_with(removed, following) || starts_with(hunk.text, following)) return true;
  }
  return false;
}
[[nodiscard]] bool unique_context(std::string_view text, std::string_view context) {
  if (context.empty()) return false;
  const std::string needle = "\n" + std::string(context);
  const std::size_t first = index_of(text, needle);
  if (starts_with(text, context)) return first == std::string_view::npos;
  if (first == std::string_view::npos) return false;
  const std::size_t second = text.rfind(needle);
  return first == second;
}
struct Image { bool present = false; std::string value; };
[[nodiscard]] std::optional<Image> json_image(const Json& value) {
  if (value.is_null()) return Image{false, ""};
  if (value.is_string()) return Image{true, value.as_string()};
  return std::nullopt;
}
[[nodiscard]] cppan::Result<Image> project(const Image& base, const Image& edited, const Image& target,
                                           const std::string& path) {
  const std::string conflict_message = "Cannot isolate this chat's changes to " + path +
    ": overlapping or ambiguous edits. Review and commit manually.";
  const auto conflict = [&]() -> cppan::Result<Image> {
    return cppan::unexpected(commit_error(conflict_message));
  };
  auto equality = [](const Image& left, const Image& right) {
    return left.present == right.present && (!left.present || left.value == right.value);
  };
  if (equality(base, target)) return edited;
  if (equality(base, edited)) return target;
  if (!base.present || !edited.present || !target.present) return conflict();
  const auto foreign_opt = hunks(base.value, target.value);
  if (!foreign_opt.has_value()) {
    return cppan::unexpected(commit_error("Changes too large to attribute safely. Review and commit manually."));
  }
  const std::vector<Hunk>& foreign = *foreign_opt;
  for (const Hunk& foreign_hunk : foreign) {
    if (ambiguous_gap(base.value, foreign_hunk)) return conflict();
  }
  const auto own_opt = hunks(base.value, edited.value);
  if (!own_opt.has_value()) {
    return cppan::unexpected(commit_error("Changes too large to attribute safely. Review and commit manually."));
  }
  const std::vector<Hunk>& own_hunks = *own_opt;
  std::size_t index = 0;
  long long shift = 0;
  std::size_t left = 0;
  bool verified = false;
  std::size_t cursor = 0;
  std::string result;
  for (const Hunk& own : own_hunks) {
    const Hunk* next = index < foreign.size() ? &foreign[index] : nullptr;
    while (next != nullptr && next->end <= own.start) {
      if (next->start == own.start && own.start == own.end) return conflict();
      shift += static_cast<long long>(next->text.size()) - static_cast<long long>(next->end - next->start);
      left = next->end;
      ++index;
      next = index < foreign.size() ? &foreign[index] : nullptr;
      verified = false;
    }
    const std::size_t right = next != nullptr ? next->start : base.value.size();
    if (own.end > right || (own.start == own.end && own.start == right && next != nullptr)) return conflict();
    const bool append = own.start == base.value.size() && left == base.value.size() &&
      ends_with(base.value, "\n") && ends_with(target.value, "\n") && !ends_with(target.value, own.text);
    if (!verified && !append) {
      const std::string span = slice(base.value, left, right);
      if (!unique_context(base.value, span) || !unique_context(target.value, span)) return conflict();
      verified = true;
    }
    const long long target_end_signed = static_cast<long long>(own.start) + shift;
    const std::size_t target_end = target_end_signed < 0 ? 0 : static_cast<std::size_t>(target_end_signed);
    result += slice(target.value, cursor, target_end) + own.text;
    const long long next_cursor = static_cast<long long>(own.end) + shift;
    cursor = next_cursor < 0 ? 0 : static_cast<std::size_t>(next_cursor);
  }
  result += slice(target.value, cursor, target.value.size());
  return Image{true, std::move(result)};
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> toolChanges(std::string_view name, const cppan::Json& value) {
  if (!is_object(value)) return Json::array();
  if (name == "edit" || name == "write") {
    if (!mutation(&value) || value_is_null(value.find("after")) ||
        string_or_null_equal(value.find("before"), value.find("after"))) {
      return Json::array();
    }
    const bool before_null = value_is_null(value.find("before"));
    if (name == "edit") {
      if (before_null) return Json::array();
    } else {
      const std::string expected_operation = before_null ? "create" : "update";
      const Json* operation = value.find("operation");
      if (operation == nullptr || !operation->is_string() || operation->as_string() != expected_operation) {
        return Json::array();
      }
    }
    Json::Array result;
    result.push_back(js_numbers(value));
    return Json::array(std::move(result));
  }
  if (name != "apply_patch") return Json::array();
  const Json* phase = value.find("phase");
  if (phase == nullptr || !phase->is_string() || phase->as_string() != "commit") return Json::array();
  if (!strict_false(value.find("cancelled"))) return Json::array();
  const Json* operations = value.find("operations");
  if (operations == nullptr || !operations->is_array()) return Json::array();
  Json::Array changes;
  for (const Json& op : operations->as_array()) {
    if (!is_object(op)) return Json::array();
    const Json* status = op.find("status");
    if (status == nullptr || !status->is_string() || status->as_string() != "completed") return Json::array();
    const Json* op_changes = op.find("changes");
    if (op_changes == nullptr || !op_changes->is_array()) return Json::array();
    const Json::Array& list = op_changes->as_array();
    const Json* first = list.empty() ? nullptr : &list[0];
    const Json* second = list.size() > 1 ? &list[1] : nullptr;
    const Json* kind = op.find("kind");
    const bool is_move = kind != nullptr && kind->is_string() && kind->as_string() == "move";
    if (!mutation(first) || list.size() != (is_move ? 2u : 1u)) return Json::array();
    if (kind == nullptr || !kind->is_string()) return Json::array();
    const std::string& kind_name = kind->as_string();
    if (kind_name == "add") {
      if (value_is_null(first->find("after"))) return Json::array();
    } else if (kind_name == "update") {
      if (value_is_null(first->find("before")) || value_is_null(first->find("after"))) return Json::array();
    } else if (kind_name == "delete") {
      if (!value_is_null(first->find("after"))) return Json::array();
    } else if (kind_name == "move") {
      if (value_is_null(first->find("after")) || !mutation(second) || !value_is_null(second->find("after"))) {
        return Json::array();
      }
      changes.push_back(js_numbers(*second));
    } else {
      return Json::array();
    }
    if (!string_or_null_equal(first->find("before"), first->find("after"))) {
      changes.push_back(js_numbers(*first));
    }
  }
  return Json::array(std::move(changes));
}
[[nodiscard]] cppan::Result<cppan::Json> isolate(const cppan::Json& changes, const cppan::Json& head,
                                                 const cppan::Json& index, const cppan::Json& work) {
  if (changes.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'length')"});
  }
  if (!changes.is_array()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "changes is not iterable"});
  }
  struct Change { std::string path; Image before; Image after; };
  std::vector<Change> parsed;
  parsed.reserve(changes.as_array().size());
  for (const Json& item : changes.as_array()) {
    if (!item.is_object()) {
      return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'path')"});
    }
    const Json* path = item.find("path");
    const Json* before = item.find("before");
    const Json* after = item.find("after");
    if (!is_string(path)) {
      return cppan::unexpected(cppan::PortError{"TypeError", "path is not a string"});
    }
    Image before_image;
    if (before != nullptr) {
      if (before->is_null()) before_image = Image{false, ""};
      else if (before->is_string()) before_image = Image{true, before->as_string()};
    }
    Image after_image;
    if (after != nullptr) {
      if (after->is_null()) after_image = Image{false, ""};
      else if (after->is_string()) after_image = Image{true, after->as_string()};
    }
    parsed.push_back(Change{path->as_string(), std::move(before_image), std::move(after_image)});
  }
  auto work_image_opt = json_image(work);
  auto head_image_opt = json_image(head);
  auto index_image_opt = json_image(index);
  if (!work_image_opt.has_value() || !head_image_opt.has_value() || !index_image_opt.has_value()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "expected edit image is not a string or null"});
  }
  Image work_image = *work_image_opt;
  Image head_image = *head_image_opt;
  Image index_image = *index_image_opt;
  for (std::size_t offset = parsed.size(); offset > 0; --offset) {
    const Change& change = parsed[offset - 1];
    const auto projected = project(change.after, change.before, work_image, change.path);
    if (!projected.has_value()) return cppan::unexpected(projected.error());
    work_image = *projected;
  }
  for (const Change& change : parsed) {
    const bool same = head_image.present == index_image.present &&
      (!head_image.present || head_image.value == index_image.value);
    const auto projected_head = project(change.before, change.after, head_image, change.path);
    if (!projected_head.has_value()) return cppan::unexpected(projected_head.error());
    head_image = *projected_head;
    if (same) {
      index_image = head_image;
    } else {
      const auto projected_index = project(change.before, change.after, index_image, change.path);
      if (!projected_index.has_value()) return cppan::unexpected(projected_index.error());
      index_image = *projected_index;
    }
  }
  auto encode_image = [](const Image& image) -> Json {
    return image.present ? Json::string(image.value) : Json::null();
  };
  return Json::object({{"head", encode_image(head_image)}, {"index", encode_image(index_image)}});
}
[[nodiscard]] const cppan::Json& empty_change_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] const cppan::Json* toolChangesFast(std::string_view name, const cppan::Json& value) {
  if (!value.is_object() || (name != "edit" && name != "write" && name != "apply_patch")) {
    return &empty_change_array();
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = toolChanges(name, value);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* isolateFast(const cppan::Json& changes, const cppan::Json& head,
                                            const cppan::Json& index, const cppan::Json& work) {
  if (changes.is_array() && changes.as_array().empty() && head.is_null() && index.is_null() &&
      (work.is_null() || work.is_string())) {
    static const cppan::Json value = cppan::Json::object(
        {{"head", cppan::Json::null()}, {"index", cppan::Json::null()}});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = isolate(changes, head, index, work);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace commit_edits
