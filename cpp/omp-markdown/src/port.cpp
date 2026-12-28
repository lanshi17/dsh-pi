// Port of src.terminal.omp.markdown (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module markdown;
namespace markdown {
[[nodiscard]] cppan::Result<cppan::Json> getMarkdownTheme() {
  return cppan::Json::object(
      {{"resolveMermaidAscii", cppan::Json::object({{"$opaque", cppan::Json::string("function")}})}});
}
}  // namespace markdown
