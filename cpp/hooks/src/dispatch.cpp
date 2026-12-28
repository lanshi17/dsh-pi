// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import hooks;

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
  registry.add("hooksFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("hooksFilePath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "hooksFilePath", 0);
    return cppan::encode_result(hooks::hooksFilePath(arg0));
  });

  registry.add("userHooksFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("userHooksFilePath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "userHooksFilePath", 0);
    return cppan::encode_result(hooks::userHooksFilePath(arg0));
  });

  registry.add("trustFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("trustFilePath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "trustFilePath", 0);
    return cppan::encode_result(hooks::trustFilePath(arg0));
  });

  registry.add("parseHooksJson", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseHooksJson", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseHooksJson", 0);
    return cppan::encode_result(hooks::parseHooksJson(arg0));
  });

  registry.add("isFileTrusted", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("isFileTrusted", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "isFileTrusted", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "isFileTrusted", 1);
    return cppan::encode_result(hooks::isFileTrusted(arg0, arg1));
  });

  registry.add("hooksStatusText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("hooksStatusText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "hooksStatusText", 0);
    return cppan::encode_result(hooks::hooksStatusText(arg0));
  });

  registry.add("setHooksEnabled", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("setHooksEnabled", args.size(), 1, 1);
    const auto arg0 = cppan::decode<bool>(args.at(0), "setHooksEnabled", 0);
    return cppan::encode_result(hooks::setHooksEnabled(arg0));
  });

  registry.add("isHooksEnabled", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("isHooksEnabled", args.size(), 0, 0);
    return cppan::encode_result(hooks::isHooksEnabled());
  });

}
