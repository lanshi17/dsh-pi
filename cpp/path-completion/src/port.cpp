// Port of src.terminal.chat.composer.path-completion (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cstddef>
#include <cstdlib>
#include <filesystem>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module path_completion;
namespace path_completion {
namespace {
using cppan::Json;
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out(text);
  for (char& ch : out) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
  return out;
}
[[nodiscard]] std::string normalize_absolute(std::string_view path) {
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= path.size()) {
    const std::size_t slash = path.find('/', start);
    const std::string segment = std::string(slash == std::string_view::npos ? path.substr(start)
                                                                           : path.substr(start, slash - start));
    if (segment == "..") { if (!parts.empty()) parts.pop_back(); }
    else if (!segment.empty() && segment != ".") parts.push_back(segment);
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  std::string result = "/";
  for (std::size_t index = 0; index < parts.size(); ++index) {
    if (index > 0) result += "/";
    result += parts[index];
  }
  return result;
}
[[nodiscard]] std::string base_cwd() {
  std::error_code error;
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    std::filesystem::path canonical = std::filesystem::canonical(pwd, error);
    if (!error) return canonical.string();
    std::filesystem::path absolute = std::filesystem::absolute(pwd, error);
    if (!error) return absolute.string();
  }
  return std::filesystem::current_path(error).string();
}
[[nodiscard]] std::string resolve_path(std::string_view first, std::string_view second) {
  if (second.starts_with('/')) return normalize_absolute(second);
  if (first.starts_with('/')) return normalize_absolute(std::string(first) + "/" + std::string(second));
  if (first.empty()) return normalize_absolute(base_cwd() + "/" + std::string(second));
  return normalize_absolute(base_cwd() + "/" + std::string(first) + "/" + std::string(second));
}
struct Choice { std::string value; std::string label; std::string description; bool directory; };
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> pathArgumentCompletions(std::string_view prefix, std::string_view cwd,
                                                               const cppan::Json& home) {
  if (prefix.find('\n') != std::string_view::npos) return Json::array();
  std::string display(prefix);
  for (char& ch : display) if (ch == '\\') ch = '/';
  const std::size_t slash = display.rfind('/');
  const std::string directory_display = slash == std::string::npos ? "" : display.substr(0, slash + 1);
  const std::string fragment = slash == std::string::npos ? display : display.substr(slash + 1);
  std::string directory;
  if (directory_display.starts_with("~/")) {
    const std::string home_path = home.is_string() ? home.as_string() : "";
    directory = resolve_path(home_path, std::string_view(directory_display).substr(2));
  } else if (directory_display.starts_with('/')) {
    directory = normalize_absolute(directory_display);
  } else {
    directory = resolve_path(cwd, directory_display);
  }
  std::error_code error;
  std::filesystem::directory_iterator iterator(directory, error);
  if (error) return Json::array();
  const bool show_hidden = fragment.starts_with('.');
  const std::string fragment_lower = lower_ascii(fragment);
  std::vector<Choice> choices;
  for (; iterator != std::filesystem::directory_iterator(); iterator.increment(error)) {
    if (error) break;
    const std::filesystem::directory_entry& entry = *iterator;
    const std::string name = entry.path().filename().string();
    if (!show_hidden && name.starts_with('.')) continue;
    if (!lower_ascii(name).starts_with(fragment_lower)) continue;
    std::error_code link_error;
    const auto symlink_status = entry.symlink_status(link_error);
    if (link_error) continue;
    bool is_directory = std::filesystem::is_directory(symlink_status);
    if (!is_directory && std::filesystem::is_symlink(symlink_status)) {
      std::error_code stat_error;
      is_directory = std::filesystem::is_directory(entry.path(), stat_error);
    }
    choices.push_back(Choice{directory_display + name + (is_directory ? "/" : ""),
                             name + (is_directory ? "/" : ""),
                             is_directory ? "Folder" : "File", is_directory});
  }
  std::stable_sort(choices.begin(), choices.end(), [](const Choice& left, const Choice& right) {
    if (left.directory != right.directory) return left.directory;
    return left.label < right.label;
  });
  Json::Array result;
  for (std::size_t index = 0; index < choices.size() && index < 20; ++index) {
    result.push_back(Json::object({{"value", Json::string(choices[index].value)},
                                   {"label", Json::string(choices[index].label)},
                                   {"description", Json::string(choices[index].description)}}));
  }
  return Json::array(std::move(result));
}
}  // namespace path_completion
