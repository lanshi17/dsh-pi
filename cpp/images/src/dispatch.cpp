// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import images;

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
  registry.add("imageLine", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("imageLine", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "imageLine", 0);
    return cppan::encode_result(images::imageLine(arg0));
  });

  registry.add("splitImages", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("splitImages", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "splitImages", 0);
    return cppan::encode_result(images::splitImages(arg0));
  });

  registry.add("resolveImagePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("resolveImagePath", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "resolveImagePath", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "resolveImagePath", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "resolveImagePath", 2);
    return cppan::encode_result(images::resolveImagePath(arg0, arg1, arg2));
  });

  registry.add("readLocalImage", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("readLocalImage", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readLocalImage", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "readLocalImage", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "readLocalImage", 2);
    return cppan::encode_result(images::readLocalImage(arg0, arg1, arg2));
  });

}
