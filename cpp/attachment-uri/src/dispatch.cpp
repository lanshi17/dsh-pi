// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import attachment_uri;

namespace {

template <typename... Args>
[[noreturn]] void bad_arity(const char* fn, std::size_t got, std::size_t lowest,
                            std::size_t highest) {
  std::string expected = std::to_string(lowest);
  if (highest != lowest) expected += " to " + std::to_string(highest);
  throw cppan::PortError{"TypeError", std::string(fn) + "() takes " + expected +
                                            " arguments (" + std::to_string(got) + " given)"};
}

}  // namespace

void cppan_register(cppan::Registry& registry) {
  registry.add("decodeBase64", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("decodeBase64", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "decodeBase64", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "decodeBase64", 1);
    return cppan::encode_result(attachment_uri::decodeBase64(arg0, arg1));
  });

  registry.add("rasterPayload", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("rasterPayload", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "rasterPayload", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "rasterPayload", 1);
    return cppan::encode_result(attachment_uri::rasterPayload(arg0, arg1));
  });

  registry.add("decodeAttachmentUri", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("decodeAttachmentUri", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "decodeAttachmentUri", 0);
    return cppan::encode_result(attachment_uri::decodeAttachmentUri(arg0));
  });

}
