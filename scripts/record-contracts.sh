#!/usr/bin/env bash
# Run existing Laravel feature tests with a testing-only recorder; never contact a live API.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
module=${1:-}
case "$module" in
  m0) filter='StaffAccessTest' ;;
  m1) filter='ShopCatalogue|SizeChart|PublicConsultation|AppointmentEmail' ;;
  m2) filter='CustomerAuth|Passkey|CustomerOrder|CustomerConsultation' ;;
  m3) filter='StaffAuth|StaffAccess|PasswordReset|Team' ;;
  m4) filter='CustomerTest|Fitting|Measurement' ;;
  m5) filter='OrderTest|OrderWorkflow|OrderSource|OrderAttachment' ;;
  m6) filter='Production|FrontDesk|Handover' ;;
  m7) filter='Delivery' ;;
  m8) filter='StudioSale|Catalogue|SizeChart' ;;
  m9) filter='ConsultationTest' ;;
  m10) filter='Overview|Finance|Salary' ;;
  *) echo 'Usage: scripts/record-contracts.sh m0|m1|...|m10' >&2; exit 2 ;;
esac
output="$repo/apps/edge-api/test/contracts/$module"
mkdir -p "$output"
export APP_ENV=testing DB_CONNECTION=sqlite DB_DATABASE=:memory: DB_URL=''
export CACHE_STORE=array SESSION_DRIVER=array QUEUE_CONNECTION=sync MAIL_MAILER=array LOG_CHANNEL=stderr
export NY_RECORD_CONTRACTS=1 NY_CONTRACT_OUTPUT="$output"
cd "$repo/apps/api"
# Suppress PHPUnit diffs because request assertions can contain generated credentials.
if ! vendor/bin/phpunit --bootstrap "$repo/scripts/contract-recorder/bootstrap.php" --filter "$filter" > /dev/null 2>&1; then
  echo 'Contract tests failed; raw PHPUnit output was suppressed to protect credentials. Run the tests normally for diagnosis.' >&2
  exit 1
fi
printf 'Scrubbed %s contracts saved.\n' "$module"
