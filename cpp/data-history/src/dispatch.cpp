// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import data_history;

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
  registry.add("previewHistory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("previewHistory", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "previewHistory", 0);
    return cppan::encode_result(data_history::previewHistory(arg0));
  });

  registry.add("latestSessionIn", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("latestSessionIn", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "latestSessionIn", 0);
    return cppan::encode_result(data_history::latestSessionIn(arg0));
  });

  registry.add("listHistory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("listHistory", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "listHistory", 0);
    return cppan::encode_result(data_history::listHistory(arg0));
  });

  registry.add("archiveHistory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("archiveHistory", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "archiveHistory", 0);
    const auto arg1 = cppan::decode<bool>(args.at(1), "archiveHistory", 1);
    return cppan::encode_result(data_history::archiveHistory(arg0, arg1));
  });

  registry.add("labelHistory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("labelHistory", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "labelHistory", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "labelHistory", 1);
    return cppan::encode_result(data_history::labelHistory(arg0, arg1));
  });

}
