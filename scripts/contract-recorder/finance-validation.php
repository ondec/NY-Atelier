<?php

// Local-only M10 validation goldens for reports and payroll. Every input is synthetic;
// the staff bearer exists only in memory and is never written to the fixture.
if (getenv('APP_ENV') !== 'testing' || getenv('DB_CONNECTION') !== 'sqlite' || getenv('DB_DATABASE') !== ':memory:') {
    throw new RuntimeException('Finance validation recording requires an isolated testing database.');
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
$staff = new App\Models\User(['name' => 'Validation staff', 'email' => 'finance-validation@example.test', 'password' => bin2hex(random_bytes(32))]);
$staff->forceFill(['staff_role' => 'owner', 'staff_active' => true])->save();
$bearer = $staff->createToken('validation', ['staff'])->plainTextToken;
$id='22222222-2222-4222-8222-222222222222';$entry='33333333-3333-4333-8333-333333333333';
$draft=['request_id'=>$id,'label'=>'Test week','period_start'=>'2026-11-02','period_end'=>'2026-11-06','prepared_by'=>'Test preparer','entries'=>[['id'=>$entry,'name'=>'Test tailor','lines'=>[['description'=>'Shirts','quantity'=>4,'amount_minor'=>50000,'order_reference'=>null]],'adjustment_minor'=>-5000,'adjustment_reason'=>'Agreed advance']]];
Illuminate\Support\Facades\DB::table('salary_batches')->insert(['id'=>$id,'label'=>'Validation batch','period_start'=>'2026-11-02','period_end'=>'2026-11-06','prepared_by'=>'Test preparer','status'=>'approved','entries'=>json_encode($draft['entries']),'version'=>1]);
$base=['request_id'=>'44444444-4444-4444-8444-444444444444','version'=>1,'action'=>'payment','actor'=>'Test manager'];
$pay=['entry_id'=>$entry,'amount_minor'=>1,'paid_on'=>'2026-11-30','method'=>'Cash','reference'=>'TEST'];
$cases=[['POST','/demo/staff/salaries',[]],['PATCH',"/demo/staff/salaries/$id",[]]];
foreach (['/demo/staff/overview','/demo/staff/finances/overview'] as $route) foreach ([null,'all',['year']] as $period) $cases[]=['GET',$route,['period'=>$period]];
foreach (['request_id'=>'bad','label'=>null,'period_start'=>'bad','period_end'=>'2026-01-01','prepared_by'=>1,'entries'=>[]] as $key=>$value) $cases[]=['POST','/demo/staff/salaries',array_replace($draft,[$key=>$value])];
foreach (['id'=>'bad','name'=>null,'lines'=>[],'adjustment_minor'=>'1.5','adjustment_reason'=>null] as $key=>$value){$d=$draft;$d['entries'][0][$key]=$value;$cases[]=['POST','/demo/staff/salaries',$d];}
foreach (['description'=>null,'quantity'=>10001,'amount_minor'=>-1,'order_reference'=>'NO-SUCH-ORDER'] as $key=>$value){$d=$draft;$d['entries'][0]['lines'][0][$key]=$value;$cases[]=['POST','/demo/staff/salaries',$d];}
$d=$draft;$d['entries'][]=$draft['entries'][0];$cases[]=['POST','/demo/staff/salaries',$d];
$d=$draft;$d['entries'][]=array_replace($draft['entries'][0],['id'=>'55555555-5555-4555-8555-555555555555','name'=>'TEST TAILOR']);$cases[]=['POST','/demo/staff/salaries',$d];
$d=$draft;$d['entries'][0]['lines'][0]['extra']='bad';$cases[]=['POST','/demo/staff/salaries',$d];
foreach (['request_id'=>'bad','version'=>'01','action'=>'bad','actor'=>null] as $key=>$value) $cases[]=['PATCH',"/demo/staff/salaries/$id",array_replace($base,[$key=>$value])];
foreach (['return','reopen'] as $action) $cases[]=['PATCH',"/demo/staff/salaries/$id",array_replace($base,['action'=>$action])];
$cases[]=['PATCH',"/demo/staff/salaries/$id",$base];
foreach (['entry_id'=>'bad','amount_minor'=>0,'paid_on'=>'2026-12-01','method'=>'Card','reference'=>null] as $key=>$value) $cases[]=['PATCH',"/demo/staff/salaries/$id",array_replace($base,$pay,[$key=>$value])];
$kernel=$app->make(Illuminate\Contracts\Http\Kernel::class);$fixtures=[];
foreach ($cases as $i=>[$method,$route,$input]){
 Illuminate\Support\Facades\Auth::forgetGuards();
 $request=Illuminate\Http\Request::create('/api'.$route,$method,$method==='GET'?$input:[],[],[],['HTTP_ACCEPT'=>'application/json','CONTENT_TYPE'=>'application/json','HTTP_AUTHORIZATION'=>'Bearer '.$bearer,'REMOTE_ADDR'=>'192.0.2.'.($i+1)],$method==='GET'?null:json_encode((object)$input,JSON_THROW_ON_ERROR));
 $response=$kernel->handle($request);$body=json_decode($response->getContent(),false,512,JSON_THROW_ON_ERROR);
 if($response->getStatusCode()!==422)throw new RuntimeException('Finance case '.$i.' did not fail validation.');
 NyAtelier\Contracts\assertProductionBody($body);$fixtures[]=['name'=>'Finance validation '.$i,'method'=>$method,'route'=>$route,'input'=>(object)$input,'body'=>$body];$kernel->terminate($request,$response);
}
file_put_contents(dirname(__DIR__,2).'/apps/edge-api/test/fixtures/finance-validation.json',json_encode($fixtures,JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR)."\n");echo count($fixtures)." finance validation goldens recorded.\n";
