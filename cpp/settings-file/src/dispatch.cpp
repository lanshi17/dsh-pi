// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import settings_file;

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
  registry.add("settingsFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("settingsFilePath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "settingsFilePath", 0);
    return cppan::encode_result(settings_file::settingsFilePath(arg0));
  });

  registry.add("readTuiSettings", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readTuiSettings", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readTuiSettings", 0);
    return cppan::encode_result(settings_file::readTuiSettings(arg0));
  });

  registry.add("mergeTuiSettings", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("mergeTuiSettings", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "mergeTuiSettings", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "mergeTuiSettings", 1);
    return cppan::encode_result(settings_file::mergeTuiSettings(arg0, arg1));
  });

  registry.add("writeTuiSettings", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeTuiSettings", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeTuiSettings", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "writeTuiSettings", 1);
    return cppan::encode_result(settings_file::writeTuiSettings(arg0, arg1));
  });

  registry.add("settingsSnapshot", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("settingsSnapshot", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "settingsSnapshot", 0);
    return cppan::encode_result(settings_file::settingsSnapshot(arg0));
  });

  registry.add("toggleSetting", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("toggleSetting", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "toggleSetting", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "toggleSetting", 1);
    return cppan::encode_result(settings_file::toggleSetting(arg0, arg1));
  });

  registry.add("settingsRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("settingsRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "settingsRows", 0);
    return cppan::encode_result(settings_file::settingsRows(arg0));
  });

  registry.add("formatSettingsPanelRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatSettingsPanelRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatSettingsPanelRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatSettingsPanelRows", 1);
    return cppan::encode_result(settings_file::formatSettingsPanelRows(arg0, arg1));
  });

}
