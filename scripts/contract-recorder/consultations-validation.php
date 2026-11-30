<?php

// Local-only M9 validation goldens for consultation requests and replies. Every input is synthetic;
// the staff bearer exists only in memory and is never written to the fixture.
if (getenv('APP_ENV') !== 'testing' || getenv('DB_CONNECTION') !== 'sqlite' || getenv('DB_DATABASE') !== ':memory:') {
    throw new RuntimeException('Consultation validation recording requires an isolated testing database.');
}
putenv('APP_DEBUG=false');
$_ENV['APP_DEBUG'] = $_SERVER['APP_DEBUG'] = 'false';
$api = dirname(__DIR__, 2).'/apps/api';
require $api.'/vendor/autoload.php';
require_once __DIR__.'/scrub.php';
$app = require $api.'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
config(['app.env' => 'testing', 'app.debug' => false, 'database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'cache.default' => 'array', 'hashing.bcrypt.rounds' => 4]);
Illuminate\Support\Facades\Artisan::call('migrate', ['--force' => true]);
Illuminate\Support\Carbon::setTestNow('2026-11-30 12:00:00');
$staff = new App\Models\User(['name' => 'Validation staff', 'email' => 'consultations-validation@example.test', 'password' => bin2hex(random_bytes(32))]);
$staff->forceFill(['staff_role' => 'owner', 'staff_active' => true])->save();
$bearer = $staff->createToken('validation', ['staff'])->plainTextToken;
config(['demo.enabled' => true]);
$id = '22222222-2222-4222-8222-222222222222';
$customer = App\Models\Customer::query()->create(['name' => config('demo.customer_name')]);
Illuminate\Support\Facades\DB::table('consultations')->insert(['id' => $id, 'customer_id' => $customer->id, 'method' => 'virtual', 'purpose' => 'Custom clothing', 'preferredDate' => '2026-12-10', 'preferredTime' => '10:00', 'status' => 'awaiting-confirmation', 'version' => 1]);
$book = ['id' => '33333333-3333-4333-8333-333333333333', 'method' => 'virtual', 'purpose' => 'Custom clothing', 'preferredDate' => '2026-12-10', 'preferredTime' => '10:00'];
$options = [['date' => '2026-12-10', 'time' => '12:00'], ['date' => '2026-12-10', 'time' => '14:00']];
$propose = ['action' => 'propose', 'version' => 1, 'options' => $options];
$cases = [['POST','/demo/consultations',[]], ['PATCH',"/demo/consultations/$id/staff",[]], ['PATCH',"/demo/consultations/$id/customer",[]]];
foreach (['1:00','24:00','10:00:00',123,null] as $time) $cases[] = ['POST','/demo/consultations',array_replace($book,['preferredTime'=>$time])];
foreach ([null,[],[$options[0]],array_fill(0,4,$options[0]),'bad',[['date'=>'bad','time'=>'25:00'],['date'=>'2026-12-10','time'=>'12:00','extra'=>'bad']]] as $value) $cases[] = ['PATCH',"/demo/consultations/$id/staff",array_replace($propose,['options'=>$value])];
$cases[] = ['PATCH',"/demo/consultations/$id/staff",['action'=>'propose','version'=>true,'options'=>[]]];
$cases[] = ['PATCH',"/demo/consultations/$id/staff",['action'=>'bad','version'=>'01']];
$cases[] = ['PATCH',"/demo/consultations/$id/staff",array_replace($propose,['options'=>[$options[0],$options[0]]])];
$cases[] = ['PATCH',"/demo/consultations/$id/staff",array_replace($propose,['options'=>[['date'=>'2000-01-01','time'=>'12:00'],$options[1]]])];
$cases[] = ['PATCH',"/demo/consultations/$id/customer",['action'=>'accept','version'=>0,'option'=>-1]];
$cases[] = ['POST','/demo/consultations',array_replace($book,['preferredDate'=>'2000-01-01'])];
$cases[] = ['POST','/demo/consultations',array_replace($book,['notes'=>str_repeat('a',1001),'purpose'=>str_repeat('a',151)])];
$kernel=$app->make(Illuminate\Contracts\Http\Kernel::class);$fixtures=[];
foreach ($cases as $i=>[$method,$route,$input]) {
 Illuminate\Support\Facades\Auth::forgetGuards();
 $request=Illuminate\Http\Request::create('/api'.$route,$method,[],[],[],['HTTP_ACCEPT'=>'application/json','CONTENT_TYPE'=>'application/json','HTTP_AUTHORIZATION'=>'Bearer '.$bearer,'REMOTE_ADDR'=>'192.0.2.'.($i+1)],json_encode((object)$input,JSON_THROW_ON_ERROR));
 $response=$kernel->handle($request);$body=json_decode($response->getContent(),false,512,JSON_THROW_ON_ERROR);
 if($response->getStatusCode()!==422)throw new RuntimeException('Consultation case '.$i.' did not fail validation.');
 NyAtelier\Contracts\assertProductionBody($body);
 $fixtures[]=['name'=>'Consultation validation '.$i,'method'=>$method,'route'=>$route,'input'=>(object)$input,'body'=>$body];$kernel->terminate($request,$response);
}
file_put_contents(dirname(__DIR__,2).'/apps/edge-api/test/fixtures/consultations-validation.json',json_encode($fixtures,JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR)."\n");
echo count($fixtures)." consultation validation goldens recorded.\n";
