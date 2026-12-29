// Port of src.terminal.components.transcript.transcript-viewport (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module transcript_viewport;
namespace transcript_viewport {
[[nodiscard]] TranscriptScrollStateFast createTranscriptScrollStateFast() {
  return TranscriptScrollStateFast{true};
}
[[nodiscard]] cppan::Result<cppan::Json> createTranscriptScrollState() {
  using cppan::Json;
  const TranscriptScrollStateFast state = createTranscriptScrollStateFast();
  Json::Object out;
  out.emplace_back("offsetFromTop", state.offset_from_top_undefined
                                        ? Json::object({{"$opaque", Json::string("undefined")}})
                                        : Json::null());
  return Json::object(std::move(out));
}
}  // namespace transcript_viewport
