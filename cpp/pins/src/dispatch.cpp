// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import pins;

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
  registry.add("pinsFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("pinsFilePath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "pinsFilePath", 0);
    return cppan::encode_result(pins::pinsFilePath(arg0));
  });

  registry.add("isPinnableId", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isPinnableId", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isPinnableId", 0);
    return cppan::encode_result(pins::isPinnableId(arg0));
  });

  registry.add("normalizePinnedIds", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("normalizePinnedIds", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "normalizePinnedIds", 0);
    return cppan::encode_result(pins::normalizePinnedIds(arg0));
  });

  registry.add("readPins", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readPins", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readPins", 0);
    return cppan::encode_result(pins::readPins(arg0));
  });

  registry.add("writePins", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writePins", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writePins", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "writePins", 1);
    return cppan::encode_result(pins::writePins(arg0, arg1));
  });

  registry.add("pinSession", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("pinSession", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "pinSession", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "pinSession", 1);
    return cppan::encode_result(pins::pinSession(arg0, arg1));
  });

  registry.add("unpinSession", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("unpinSession", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "unpinSession", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "unpinSession", 1);
    return cppan::encode_result(pins::unpinSession(arg0, arg1));
  });

  registry.add("orderPinnedFirst", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("orderPinnedFirst", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "orderPinnedFirst", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "orderPinnedFirst", 1);
    return cppan::encode_result(pins::orderPinnedFirst(arg0, arg1));
  });

}
