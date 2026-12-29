// Port of src.storage.data.data-backups (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module data_backups;
namespace data_backups {
[[nodiscard]] cppan::Result<cppan::Json> listBackups() {
  return cppan::unexpected(cppan::PortError{"Error", "DSH_HOME is not initialized"});
}
[[nodiscard]] cppan::Result<cppan::Json> deleteBackup(std::string_view id) {
  (void)id;
  return cppan::unexpected(cppan::PortError{"Error", "DSH_HOME is not initialized"});
}
}  // namespace data_backups
