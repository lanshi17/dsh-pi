// Shared home-directory helper for the utils C++23 port.
#pragma once
#include <cstdlib>
#include <optional>
#include <string>
#include <string_view>
#include <pwd.h>
#include <unistd.h>
#include "cppan/json.hpp"
#include "cppan/wire.hpp"

inline cppan::Result<std::string> utils_home_directory(const cppan::Json& env) {
  if (env.is_null()) return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'HOME')"});
  if (env.is_object()) {
    for (const char* key : {"HOME", "USERPROFILE"}) {
      const cppan::Json* value = env.find(key);
      if (value == nullptr || !value->is_string()) continue;
      const std::string raw = value->as_string();
      const std::size_t start = raw.find_first_not_of(" \t\n\r\f\v\u000b");
      if (start == std::string::npos) continue;
      const std::size_t end = raw.find_last_not_of(" \t\n\r\f\v");
      if (start <= end) return raw.substr(start, end - start + 1);
    }
  }
#if !defined(_WIN32)
  if (const struct passwd* entry = ::getpwuid(::getuid()); entry != nullptr && entry->pw_dir != nullptr) return std::string(entry->pw_dir);
#endif
  return std::string{};
}
