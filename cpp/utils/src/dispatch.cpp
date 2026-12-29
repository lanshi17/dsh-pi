// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import utils;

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
  registry.add("homeDirectory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("homeDirectory", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "homeDirectory", 0);
    return cppan::encode_result(utils::homeDirectory(arg0));
  });

  registry.add("messageOf", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("messageOf", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "messageOf", 0);
    return cppan::encode_result(utils::messageOf(arg0));
  });

  registry.add("onOff", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("onOff", args.size(), 1, 1);
    const auto arg0 = cppan::decode<bool>(args.at(0), "onOff", 0);
    return cppan::encode_result(utils::onOff(arg0));
  });

  registry.add("formatCount", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("formatCount", args.size(), 3, 3);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatCount", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "formatCount", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "formatCount", 2);
    return cppan::encode_result(utils::formatCount(arg0, arg1, arg2));
  });

  registry.add("messageContentText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("messageContentText", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "messageContentText", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "messageContentText", 1);
    return cppan::encode_result(utils::messageContentText(arg0, arg1));
  });

  registry.add("expandHomePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("expandHomePath", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "expandHomePath", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "expandHomePath", 1);
    return cppan::encode_result(utils::expandHomePath(arg0, arg1));
  });

  registry.add("truncateText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("truncateText", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "truncateText", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "truncateText", 1);
    return cppan::encode_result(utils::truncateText(arg0, arg1));
  });

  registry.add("escapeClosingTag", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("escapeClosingTag", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "escapeClosingTag", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "escapeClosingTag", 1);
    return cppan::encode_result(utils::escapeClosingTag(arg0, arg1));
  });

  registry.add("prefixBytes", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("prefixBytes", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "prefixBytes", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "prefixBytes", 1);
    return cppan::encode_result(utils::prefixBytes(arg0, arg1));
  });

  registry.add("isProcessAlive", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isProcessAlive", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "isProcessAlive", 0);
    return cppan::encode_result(utils::isProcessAlive(arg0));
  });

}
