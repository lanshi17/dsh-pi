// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import panels;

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
  registry.add("shortSession", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("shortSession", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "shortSession", 0);
    return cppan::encode_result(panels::shortSession(arg0));
  });

  registry.add("eventCounts", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("eventCounts", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "eventCounts", 0);
    return cppan::encode_result(panels::eventCounts(arg0));
  });

  registry.add("sectionRow", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sectionRow", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sectionRow", 0);
    return cppan::encode_result(panels::sectionRow(arg0));
  });

  registry.add("hintRow", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("hintRow", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "hintRow", 0);
    return cppan::encode_result(panels::hintRow(arg0));
  });

  registry.add("primaryRow", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("primaryRow", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "primaryRow", 0);
    return cppan::encode_result(panels::primaryRow(arg0));
  });

  registry.add("panelViewportRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("panelViewportRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<double>(args.at(0), "panelViewportRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "panelViewportRows", 1);
    return cppan::encode_result(panels::panelViewportRows(arg0, arg1));
  });

  registry.add("openRowsPanel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("openRowsPanel", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "openRowsPanel", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "openRowsPanel", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "openRowsPanel", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "openRowsPanel", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "openRowsPanel", 4);
    return cppan::encode_result(panels::openRowsPanel(arg0, arg1, arg2, arg3, arg4));
  });

}
