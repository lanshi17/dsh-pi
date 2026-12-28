// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import tokens;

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
  registry.add("recordTokenUsage", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("recordTokenUsage", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "recordTokenUsage", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "recordTokenUsage", 1);
    const auto arg2 = cppan::decode<double>(args.at(2), "recordTokenUsage", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "recordTokenUsage", 3);
    return cppan::encode_result(tokens::recordTokenUsage(arg0, arg1, arg2, arg3));
  });

  registry.add("recordEventUsage", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("recordEventUsage", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "recordEventUsage", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "recordEventUsage", 1);
    return cppan::encode_result(tokens::recordEventUsage(arg0, arg1));
  });

  registry.add("cacheHitRate", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("cacheHitRate", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "cacheHitRate", 0);
    return cppan::encode_result(tokens::cacheHitRate(arg0));
  });

  registry.add("sessionTokens", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sessionTokens", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "sessionTokens", 0);
    return cppan::encode_result(tokens::sessionTokens(arg0));
  });

  registry.add("formatTokens", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatTokens", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatTokens", 0);
    return cppan::encode_result(tokens::formatTokens(arg0));
  });

  registry.add("formatCompactTokens", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatCompactTokens", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatCompactTokens", 0);
    return cppan::encode_result(tokens::formatCompactTokens(arg0));
  });

  registry.add("formatTokenArrow", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatTokenArrow", args.size(), 2, 2);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatTokenArrow", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "formatTokenArrow", 1);
    return cppan::encode_result(tokens::formatTokenArrow(arg0, arg1));
  });

  registry.add("usageLines", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("usageLines", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "usageLines", 0);
    return cppan::encode_result(tokens::usageLines(arg0));
  });

}
