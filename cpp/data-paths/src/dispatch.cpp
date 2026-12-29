// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import data_paths;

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
  registry.add("workspaceDataDir", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("workspaceDataDir", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "workspaceDataDir", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "workspaceDataDir", 1);
    return cppan::encode_result(data_paths::workspaceDataDir(arg0, arg1));
  });

  registry.add("cwdFromExec", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("cwdFromExec", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "cwdFromExec", 0);
    return cppan::encode_result(data_paths::cwdFromExec(arg0));
  });

  registry.add("checkedDataPath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("checkedDataPath", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "checkedDataPath", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "checkedDataPath", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "checkedDataPath", 2);
    return cppan::encode_result(data_paths::checkedDataPath(arg0, arg1, arg2));
  });

  registry.add("workspaceDataPath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("workspaceDataPath", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "workspaceDataPath", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "workspaceDataPath", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "workspaceDataPath", 2);
    return cppan::encode_result(data_paths::workspaceDataPath(arg0, arg1, arg2));
  });

  registry.add("storePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("storePath", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "storePath", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "storePath", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "storePath", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "storePath", 3);
    const auto arg4 = cppan::decode<std::string_view>(args.at(4), "storePath", 4);
    return cppan::encode_result(data_paths::storePath(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("writeAtomic", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeAtomic", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeAtomic", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "writeAtomic", 1);
    return cppan::encode_result(data_paths::writeAtomic(arg0, arg1));
  });

}
