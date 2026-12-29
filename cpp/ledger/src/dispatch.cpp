// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import ledger;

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
  registry.add("ledgerPath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("ledgerPath", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "ledgerPath", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "ledgerPath", 1);
    return cppan::encode_result(ledger::ledgerPath(arg0, arg1));
  });

  registry.add("validationRoot", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("validationRoot", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "validationRoot", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "validationRoot", 1);
    return cppan::encode_result(ledger::validationRoot(arg0, arg1));
  });

  registry.add("loadLedger", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("loadLedger", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "loadLedger", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "loadLedger", 1);
    return cppan::encode_result(ledger::loadLedger(arg0, arg1));
  });

  registry.add("saveLedger", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("saveLedger", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "saveLedger", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "saveLedger", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "saveLedger", 2);
    return cppan::encode_result(ledger::saveLedger(arg0, arg1, arg2));
  });

  registry.add("replaceCandidate", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("replaceCandidate", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "replaceCandidate", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "replaceCandidate", 1);
    return cppan::encode_result(ledger::replaceCandidate(arg0, arg1));
  });

  registry.add("nextCandidateId", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("nextCandidateId", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "nextCandidateId", 0);
    return cppan::encode_result(ledger::nextCandidateId(arg0));
  });

  registry.add("ensureDir", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("ensureDir", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "ensureDir", 0);
    return cppan::encode_result(ledger::ensureDir(arg0));
  });

}
