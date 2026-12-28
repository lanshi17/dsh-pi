// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import ocr;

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
  registry.add("responsesOcrTarget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("responsesOcrTarget", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "responsesOcrTarget", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "responsesOcrTarget", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "responsesOcrTarget", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "responsesOcrTarget", 3);
    return cppan::encode_result(ocr::responsesOcrTarget(arg0, arg1, arg2, arg3));
  });

  registry.add("anthropicOcrTarget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("anthropicOcrTarget", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "anthropicOcrTarget", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "anthropicOcrTarget", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "anthropicOcrTarget", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "anthropicOcrTarget", 3);
    return cppan::encode_result(ocr::anthropicOcrTarget(arg0, arg1, arg2, arg3));
  });

  registry.add("nativeOcrTarget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("nativeOcrTarget", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "nativeOcrTarget", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "nativeOcrTarget", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "nativeOcrTarget", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "nativeOcrTarget", 3);
    return cppan::encode_result(ocr::nativeOcrTarget(arg0, arg1, arg2, arg3));
  });

}
