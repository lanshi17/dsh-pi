// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import memory;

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
  registry.add("listMemory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("listMemory", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "listMemory", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "listMemory", 1);
    return cppan::encode_result(memory::listMemory(arg0, arg1));
  });

  registry.add("memoryBudget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("memoryBudget", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "memoryBudget", 0);
    return cppan::encode_result(memory::memoryBudget(arg0));
  });

  registry.add("formatMemoryList", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatMemoryList", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatMemoryList", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatMemoryList", 1);
    return cppan::encode_result(memory::formatMemoryList(arg0, arg1));
  });

  registry.add("formatMemoryExport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatMemoryExport", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatMemoryExport", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatMemoryExport", 1);
    return cppan::encode_result(memory::formatMemoryExport(arg0, arg1));
  });

  registry.add("parseMemoryExport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseMemoryExport", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseMemoryExport", 0);
    return cppan::encode_result(memory::parseMemoryExport(arg0));
  });

  registry.add("parseMemoryTransfer", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseMemoryTransfer", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseMemoryTransfer", 0);
    return cppan::encode_result(memory::parseMemoryTransfer(arg0));
  });

}
