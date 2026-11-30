#!/usr/bin/env bash
# Run existing Laravel feature tests with a testing-only recorder; never contact a live API.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
module=${1:-}
export NY_RECORD_COMMANDS=0
case "$module" in
  m0) filter='StaffAccessTest' ;;
  m1) filter='ShopCatalogue|SizeChart|PublicConsultation|AppointmentEmail' ;;
  m2) filter='CustomerAuth|CustomerPassword|Passkey|CustomerOrder|CustomerConsultation' ;;
  m3) filter='StaffAuth|StaffAccess|StaffPasswordReset|StaffInvitation|Team' ;;
  m4) filter='DemoCustomersTest|CustomerSearchTest|FittingDetailsTest|FittingStorageTest' ;;
  m5) filter='DemoOrdersTest|DemoStaffOrderTest|DemoOrderWorkflowTest|OrderSourceTest|OrderFlowNotificationsTest|CustomerOrderTest' ;;
  m6) filter='ProductionTest|ReceptionPackagingTest|OrderFlowNotificationsTest' ;;
  m7) filter='DeliveryTest|ReceptionPackagingTest' ;;
  m8) filter='DemoStudioSaleTest|CatalogueTransferTest|SizeChartPublicationTest' ;;
  m9) filter='DemoConsultationTest' ;;
  m10) filter='OwnerOverviewTest|FinanceOverviewTest|DemoSalaryTest' ;;
  m11) filter='BootstrapPreviewStaffTest|RestorePreviewCustomersTest|WordPressCatalogueImportTest|CatalogueTransferTest::test_export_command'; export NY_RECORD_COMMANDS=1 ;;
  *) echo 'Usage: scripts/record-contracts.sh m0|m1|...|m11' >&2; exit 2 ;;
esac
output="$repo/apps/edge-api/test/contracts/$module"
mkdir -p "$output"
recording=$(mktemp -d "$output/.recording.XXXXXX")
trap 'rm -rf -- "$recording"' EXIT
export APP_ENV=testing APP_DEBUG=false DB_CONNECTION=sqlite DB_DATABASE=:memory: DB_URL=''
export CACHE_STORE=array SESSION_DRIVER=array QUEUE_CONNECTION=sync MAIL_MAILER=array LOG_CHANNEL=stderr
export NY_RECORD_CONTRACTS=1 NY_CONTRACT_OUTPUT="$recording"
cd "$repo/apps/api"
# Suppress PHPUnit diffs because request assertions can contain generated credentials.
if ! vendor/bin/phpunit --bootstrap "$repo/scripts/contract-recorder/bootstrap.php" --filter "$filter" > /dev/null 2>&1; then
  echo 'Contract tests failed; raw PHPUnit output was suppressed to protect credentials. Run the tests normally for diagnosis.' >&2
  exit 1
fi
# Replace the previous successful recording only after the tests pass; remove stale hashes.
if ! compgen -G "$recording/*.json" > /dev/null; then
  echo 'No contracts recorded; the previous recording was preserved.' >&2
  exit 1
fi
find "$output" -maxdepth 1 -type f -name '*.json' -delete
mv "$recording"/*.json "$output/"
printf 'Scrubbed %s contracts saved.\n' "$module"
