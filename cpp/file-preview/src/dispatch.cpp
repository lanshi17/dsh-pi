// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import file_preview;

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
  registry.add("parseFileLocation", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("parseFileLocation", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseFileLocation", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "parseFileLocation", 1);
    return cppan::encode_result(file_preview::parseFileLocation(arg0, arg1));
  });

  registry.add("pathAtPosition", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("pathAtPosition", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "pathAtPosition", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "pathAtPosition", 1);
    const auto arg2 = cppan::decode<double>(args.at(2), "pathAtPosition", 2);
    const auto arg3 = cppan::decode<double>(args.at(3), "pathAtPosition", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "pathAtPosition", 4);
    return cppan::encode_result(file_preview::pathAtPosition(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("pathAtColumn", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("pathAtColumn", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "pathAtColumn", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "pathAtColumn", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "pathAtColumn", 2);
    return cppan::encode_result(file_preview::pathAtColumn(arg0, arg1, arg2));
  });

  registry.add("previewText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("previewText", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "previewText", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "previewText", 1);
    return cppan::encode_result(file_preview::previewText(arg0, arg1));
  });

}
