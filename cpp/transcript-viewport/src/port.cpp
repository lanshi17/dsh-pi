// Port of src.terminal.components.transcript.transcript-viewport (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module transcript_viewport;
namespace transcript_viewport {
[[nodiscard]] cppan::Result<cppan::Json> createTranscriptScrollState() {
  using cppan::Json;
  Json::Object out;
  out.emplace_back("offsetFromTop", Json::object({{"$opaque", Json::string("undefined")}}));
  return Json::object(std::move(out));
}
}  // namespace transcript_viewport
