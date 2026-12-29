// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import ocr_settings;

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
  registry.add("formatOcrSummary", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatOcrSummary", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatOcrSummary", 0);
    const auto arg1 = cppan::decode<bool>(args.at(1), "formatOcrSummary", 1);
    return cppan::encode_result(ocr_settings::formatOcrSummary(arg0, arg1));
  });

  registry.add("formatOcrKeyRow", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("formatOcrKeyRow", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatOcrKeyRow", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "formatOcrKeyRow", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "formatOcrKeyRow", 2);
    const auto arg3 = cppan::decode<bool>(args.at(3), "formatOcrKeyRow", 3);
    const auto arg4 = cppan::decode<bool>(args.at(4), "formatOcrKeyRow", 4);
    return cppan::encode_result(ocr_settings::formatOcrKeyRow(arg0, arg1, arg2, arg3, arg4));
  });

}
