package com.boatstation.app;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity implements LocationListener, SensorEventListener {
    private static final int REQ_LOCATION=1001, REQ_BLUETOOTH=1002, REQ_GPS_FEATURE=1003;
    private static final String PREFS="boat_station", BATTERY_CONFIGS="battery_configs_v2", BANK_CONFIGS="battery_banks_v1";
    private static final UUID CCCD=UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final UUID HUM_SERVICE=UUID.fromString("00000001-0000-1000-8000-00805f9b34fb");
    private static final UUID HUM_WRITE=UUID.fromString("00000002-0000-1000-8000-00805f9b34fb");
    private static final UUID HUM_NOTIFY=UUID.fromString("00000003-0000-1000-8000-00805f9b34fb");

    private WebView webView; private LocationManager locationManager; private SensorManager sensorManager;
    private Sensor accelSensor, magneticSensor; private final float[] gravity=new float[3], geomagnetic=new float[3];
    private boolean hasGravity=false,hasGeomagnetic=false,scanning=false;
    private int scanGeneration=0;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private BluetoothAdapter bluetoothAdapter; private BluetoothLeScanner bleScanner;
    private final Map<Integer,BluetoothGatt> batteryGatts=new ConcurrentHashMap<>();
    private final Map<Integer,Boolean> humDetected=new ConcurrentHashMap<>();
    private final Map<Integer,Boolean> batteryVerified=new ConcurrentHashMap<>();
    private final Map<Integer,Long> batteryLastData=new ConcurrentHashMap<>();
    private final Map<Integer,ByteArrayOutputStream> rxBuffers=new ConcurrentHashMap<>();
    // Keep slow BLE connection setup off the WebView/UI thread.
    private final ExecutorService batteryIo=Executors.newSingleThreadExecutor();
    private final Runnable statusTicker=new Runnable(){@Override public void run(){pushPhoneStatus();pollAllBatteries();handler.postDelayed(this,5000);}};
    private boolean diagnosticsServiceRequested=false;
    private final Runnable diagnosticsTicker=new Runnable(){@Override public void run(){if(!shouldMonitorBatteriesInBackground())return;pollAllBatteries();handler.postDelayed(this,10000);}};
    private boolean hasConfiguredBatteries(){try{return new JSONArray(getSharedPreferences(PREFS,MODE_PRIVATE).getString(BATTERY_CONFIGS,"[]")).length()>0;}catch(Exception ignored){return false;}}
    private boolean hasBackgroundBatteryAlarmEnabled(){try{JSONObject settings=new JSONObject(getSharedPreferences("boat_station_core",MODE_PRIVATE).getString("notificationSettings","{}")),battery=settings.optJSONObject("battery");return battery!=null&&battery.optBoolean("moduleEnabled",true)&&((battery.optJSONObject("critical")!=null&&battery.optJSONObject("critical").optBoolean("enabled",false))||(battery.optJSONObject("solarStart")!=null&&battery.optJSONObject("solarStart").optBoolean("enabled",false))||(battery.optJSONObject("solarLoss")!=null&&battery.optJSONObject("solarLoss").optBoolean("enabled",false)));}catch(Exception ignored){return false;}}
    private boolean shouldMonitorBatteriesInBackground(){return hasConfiguredBatteries()&&(BatteryDiagnosticsLogger.isEnabled(this)||hasBackgroundBatteryAlarmEnabled());}
    private void refreshBatteryDiagnosticsService(){boolean bluetoothPermission=Build.VERSION.SDK_INT<31||checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED;boolean needed=BatteryDiagnosticsLogger.isEnabled(this)&&hasConfiguredBatteries()&&bluetoothPermission;Intent service=new Intent(this,BatteryDiagnosticsService.class);if(needed){if(diagnosticsServiceRequested)return;service.setAction(BatteryDiagnosticsService.ACTION_START);try{if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.O)startForegroundService(service);else startService(service);diagnosticsServiceRequested=true;}catch(Exception ignored){}}else{diagnosticsServiceRequested=false;stopService(service);}}

    @Override protected void onCreate(Bundle b){super.onCreate(b);webView=new WebView(this);setContentView(webView);webView.setWebViewClient(new WebViewClient());webView.setWebChromeClient(new WebChromeClient());webView.getSettings().setJavaScriptEnabled(true);webView.getSettings().setDomStorageEnabled(true);webView.getSettings().setAllowFileAccess(true);webView.getSettings().setAllowContentAccess(true);webView.addJavascriptInterface(new NativeBridge(),"NativeBridge");webView.setBackgroundColor(0xFF061522);locationManager=(LocationManager)getSystemService(Context.LOCATION_SERVICE);sensorManager=(SensorManager)getSystemService(Context.SENSOR_SERVICE);accelSensor=sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);magneticSensor=sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD);BluetoothManager bm=(BluetoothManager)getSystemService(Context.BLUETOOTH_SERVICE);bluetoothAdapter=bm!=null?bm.getAdapter():null;bleScanner=bluetoothAdapter!=null?bluetoothAdapter.getBluetoothLeScanner():null;migrateBatteryStructure();webView.loadUrl("file:///android_asset/index.html");webView.postDelayed(()->{requestLocationIfNeeded();requestBluetoothIfNeeded();pushPhoneStatus();connectSavedBatteries();},800);}
    private SharedPreferences prefs(){return getSharedPreferences(PREFS,MODE_PRIVATE);} private JSONArray readArr(String key){try{return new JSONArray(prefs().getString(key,"[]"));}catch(Exception e){return new JSONArray();}} private void writeArr(String key,JSONArray a){prefs().edit().putString(key,a.toString()).apply();} private JSONArray banksArr(){return readArr(BANK_CONFIGS);} private JSONArray batArr(){return readArr(BATTERY_CONFIGS);} private int nextId(JSONArray a){int m=0;for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null)m=Math.max(m,o.optInt("id",0));}return m+1;} private JSONObject byId(JSONArray a,int id){for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&o.optInt("id",-1)==id)return o;}return null;}
    private void migrateBatteryStructure(){JSONArray bats=batArr(),banks=banksArr();if(bats.length()==0){JSONArray legacy=new JSONArray();for(int s=1;s<=2;s++){String addr=prefs().getString("battery_"+s+"_address","");if(addr==null||addr.isEmpty())continue;try{JSONObject o=new JSONObject();o.put("id",s);o.put("name",prefs().getString("battery_"+s+"_name","Batería "+s));o.put("address",addr);o.put("capacityAh",prefs().getInt("battery_"+s+"_capacity",0));o.put("bmsType","auto");o.put("bank","");legacy.put(o);}catch(Exception ignored){}}if(legacy.length()>0){bats=legacy;writeArr(BATTERY_CONFIGS,bats);}}if(bats.length()>0&&banks.length()==0){try{JSONObject bank=new JSONObject();bank.put("id",1);bank.put("name","Banco 1");banks.put(bank);writeArr(BANK_CONFIGS,banks);}catch(Exception ignored){}}if(bats.length()>0){boolean changed=false;for(int i=0;i<bats.length();i++){JSONObject o=bats.optJSONObject(i);if(o==null)continue;if(!o.has("bankId")||o.optInt("bankId",0)<=0){try{o.put("bankId",1);o.remove("bank");changed=true;}catch(Exception ignored){}}}if(changed){writeArr(BATTERY_CONFIGS,bats);writeArr(BANK_CONFIGS,banks);}}}
    private int addBankInternal(String name){JSONArray a=banksArr();int id=nextId(a);try{JSONObject o=new JSONObject();o.put("id",id);o.put("name",name==null||name.trim().isEmpty()?"Banco "+id:name.trim());a.put(o);writeArr(BANK_CONFIGS,a);}catch(Exception ignored){}return id;} private void updateBankInternal(int id,String name){JSONArray a=banksArr();JSONObject o=byId(a,id);if(o!=null)try{o.put("name",name==null||name.trim().isEmpty()?"Banco "+id:name.trim());}catch(Exception ignored){}writeArr(BANK_CONFIGS,a);} private boolean bankHasBatteries(int id){JSONArray a=batArr();for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&o.optInt("bankId",0)==id)return true;}return false;} private boolean deleteBankInternal(int id){if(bankHasBatteries(id))return false;JSONArray a=banksArr(),out=new JSONArray();for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&o.optInt("id",-1)!=id)out.put(o);}writeArr(BANK_CONFIGS,out);return true;}
    private int addBatteryInternal(int bankId,String name,int capacityAh,String bmsType){JSONArray a=batArr();int id=nextId(a);try{JSONObject o=new JSONObject();o.put("id",id);o.put("bankId",bankId);o.put("name",name==null||name.trim().isEmpty()?"Batería "+id:name.trim());o.put("address","");o.put("capacityAh",Math.max(0,capacityAh));o.put("bmsType",bmsType==null||bmsType.isEmpty()?"auto":bmsType);a.put(o);writeArr(BATTERY_CONFIGS,a);}catch(Exception ignored){}return id;} private JSONObject batteryConfig(int id){return byId(batArr(),id);} private boolean batteryExists(int id){return batteryConfig(id)!=null;} private void updateBatteryInternal(int id,int bankId,String name,int capacityAh,String bmsType,String address){JSONArray a=batArr();JSONObject o=byId(a,id);if(o!=null)try{if(bankId>0)o.put("bankId",bankId);if(name!=null)o.put("name",name.trim().isEmpty()?"Batería "+id:name.trim());if(capacityAh>=0)o.put("capacityAh",capacityAh);if(bmsType!=null)o.put("bmsType",bmsType);if(address!=null)o.put("address",address);}catch(Exception ignored){}writeArr(BATTERY_CONFIGS,a);} private void deleteBatteryInternal(int id){JSONArray a=batArr(),out=new JSONArray();for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&o.optInt("id",-1)!=id)out.put(o);}writeArr(BATTERY_CONFIGS,out);BluetoothGatt g=batteryGatts.remove(id);batteryVerified.remove(id);batteryLastData.remove(id);humDetected.remove(id);rxBuffers.remove(id);if(g!=null){try{g.disconnect();}catch(Exception ignored){}try{g.close();}catch(Exception ignored){}}}
    private JSONArray savedBanksJson(){return banksArr();} private JSONArray savedBatteriesJson(){JSONArray a=batArr();for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null)try{int id=o.optInt("id");o.put("connected",Boolean.TRUE.equals(batteryVerified.get(id)));o.put("detectedBms",Boolean.TRUE.equals(humDetected.get(id))?"Humsienk":"");Long t=batteryLastData.get(id);if(t!=null)o.put("lastDataTime",t);}catch(Exception ignored){}}return a;}
    private boolean hasLocationPermission(){return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED;}
    private void requestLocationIfNeeded(){if(!hasLocationPermission())requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},REQ_LOCATION);else startLocationUpdates();}
    private void requestGpsFeaturePermissions(){
        ArrayList<String> requested=new ArrayList<>();
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED){requested.add(Manifest.permission.ACCESS_FINE_LOCATION);requested.add(Manifest.permission.ACCESS_COARSE_LOCATION);}
        if(Build.VERSION.SDK_INT>=33&&prefs().getBoolean("gps_anchor_enabled",false)&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)requested.add(Manifest.permission.POST_NOTIFICATIONS);
        if(!requested.isEmpty())requestPermissions(requested.toArray(new String[0]),REQ_GPS_FEATURE);
    } private boolean hasBt(){if(Build.VERSION.SDK_INT<31)return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;return checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN)==PackageManager.PERMISSION_GRANTED&&checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED;} private void requestBluetoothIfNeeded(){if(!hasBt()&&Build.VERSION.SDK_INT>=31)requestPermissions(new String[]{Manifest.permission.BLUETOOTH_SCAN,Manifest.permission.BLUETOOTH_CONNECT},REQ_BLUETOOTH);} @Override public void onRequestPermissionsResult(int r,String[] p,int[] g){super.onRequestPermissionsResult(r,p,g);if((r==REQ_LOCATION||r==REQ_GPS_FEATURE)&&hasLocationPermission()){startLocationUpdates();startGpsHistoryServiceIfConfigured();}if(r==REQ_BLUETOOTH&&hasBt()){refreshScanner();connectSavedBatteries();refreshBatteryDiagnosticsService();}}
    private void startLocationUpdates(){if(!hasLocationPermission()||locationManager==null)return;try{locationManager.removeUpdates(this);}catch(SecurityException ignored){}Location newest=null;long now=System.currentTimeMillis();for(String provider:new String[]{LocationManager.GPS_PROVIDER,LocationManager.NETWORK_PROVIDER}){try{if(!locationManager.isProviderEnabled(provider))continue;locationManager.requestLocationUpdates(provider,2000L,0.5f,this);Location last=locationManager.getLastKnownLocation(provider);if(last!=null&&last.getTime()>0L&&now-last.getTime()<=120000L&&(newest==null||last.getTime()>newest.getTime()))newest=last;}catch(SecurityException|IllegalArgumentException error){android.util.Log.w("BoatStation", "Location provider unavailable: "+provider, error);}}if(newest!=null)onLocationChanged(newest);}
    @Override public void onLocationChanged(Location l){if(l==null)return;long age=System.currentTimeMillis()-l.getTime();if(age>120000L||age< -60000L)return;try{JSONObject o=new JSONObject();o.put("lat",l.getLatitude());o.put("lon",l.getLongitude());o.put("accuracy",l.hasAccuracy()?l.getAccuracy():-1);o.put("speedKts",l.hasSpeed()?l.getSpeed()*1.94384449:0);o.put("bearing",l.hasBearing()?l.getBearing():0);o.put("altitude",l.hasAltitude()?l.getAltitude():0);o.put("time",l.getTime());eval("window.BoatStation&&BoatStation.updateGPS("+o+")");}catch(Exception error){android.util.Log.w("BoatStation", "Could not forward location to Boat Station UI", error);}}
    private void applyGpsHistoryServiceSettings(boolean enabled) {
        SharedPreferences settings = prefs();
        boolean historyEnabled = settings.getBoolean("gps_history_enabled", false)
                && settings.getInt("gps_history_hours", 6) > 0;
        boolean anchorEnabled = settings.getBoolean("gps_anchor_enabled", false);
        boolean shouldRun = historyEnabled || anchorEnabled;
        if (shouldRun && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestGpsFeaturePermissions();
            return;
        }
        if (anchorEnabled && Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestGpsFeaturePermissions();
        }
        if (!shouldRun && !BoatStationCoreService.isRunning()) return;
        Intent service = new Intent(this, BoatStationCoreService.class);
        service.setAction(BoatStationCoreService.ACTION_CONFIGURE_GPS_HISTORY);
        service.putExtra(BoatStationCoreService.EXTRA_GPS_HISTORY_ENABLED, historyEnabled);
        service.putExtra(BoatStationCoreService.EXTRA_GPS_HISTORY_HOURS, settings.getInt("gps_history_hours", 6));
        service.putExtra(BoatStationCoreService.EXTRA_GPS_HISTORY_FREQUENCY, settings.getInt("gps_history_frequency", 60));
        service.putExtra(BoatStationCoreService.EXTRA_GPS_ANCHOR_ENABLED, anchorEnabled);
        service.putExtra(BoatStationCoreService.EXTRA_GPS_ANCHOR_LAT, readPreferenceDouble(settings, "gps_anchor_lat", Double.NaN));
        service.putExtra(BoatStationCoreService.EXTRA_GPS_ANCHOR_LON, readPreferenceDouble(settings, "gps_anchor_lon", Double.NaN));
        double radiusMeters = readPreferenceDouble(settings, "gps_anchor_radius_meters", settings.getInt("gps_anchor_radius", 30));
        service.putExtra(BoatStationCoreService.EXTRA_GPS_ANCHOR_RADIUS, Math.round((float) radiusMeters));
        service.putExtra(BoatStationCoreService.EXTRA_GPS_ANCHOR_RADIUS_METERS, radiusMeters);
        service.putExtra(BoatStationCoreService.EXTRA_GPS_ANCHOR_RADIUS_UNIT, settings.getString("gps_anchor_radius_unit", "m"));
        try {
            if (shouldRun && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(service);
            else startService(service);
        } catch (Exception ignored) {}
    }

    private double readPreferenceDouble(SharedPreferences settings, String key, double fallback) {
        try { return Double.parseDouble(settings.getString(key, Double.toString(fallback))); }
        catch (Exception ignored) { return fallback; }
    }

    private void startGpsHistoryServiceIfConfigured() {
        SharedPreferences settings = prefs();
        if (settings.getBoolean("gps_history_enabled", false) || settings.getBoolean("gps_anchor_enabled", false)) {
            applyGpsHistoryServiceSettings(true);
        }
    }
    private void pushPhoneStatus(){try{Intent b=registerReceiver(null,new IntentFilter(Intent.ACTION_BATTERY_CHANGED));int level=0,temp=0;boolean charging=false;if(b!=null){int raw=b.getIntExtra(BatteryManager.EXTRA_LEVEL,-1),scale=b.getIntExtra(BatteryManager.EXTRA_SCALE,100);level=scale>0?Math.round(raw*100f/scale):raw;temp=b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE,0);int st=b.getIntExtra(BatteryManager.EXTRA_STATUS,-1);charging=st==BatteryManager.BATTERY_STATUS_CHARGING||st==BatteryManager.BATTERY_STATUS_FULL;}JSONObject o=new JSONObject();o.put("battery",level);o.put("batteryTemp",temp/10.0);o.put("charging",charging);o.put("network",getNetworkLabel());o.put("model",Build.MANUFACTURER+" "+Build.MODEL);o.put("android",Build.VERSION.RELEASE);o.put("version",BuildConfig.VERSION_NAME);eval("window.BoatStation&&BoatStation.updatePhone("+o+")");}catch(Exception ignored){}} private String getNetworkLabel(){try{ConnectivityManager cm=(ConnectivityManager)getSystemService(Context.CONNECTIVITY_SERVICE);Network n=cm.getActiveNetwork();if(n==null)return"Offline";NetworkCapabilities c=cm.getNetworkCapabilities(n);if(c!=null&&c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))return"Wi-Fi";if(c!=null&&c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR))return"Datos móviles";return"Online";}catch(Exception e){return"Desconocida";}}
    private void refreshScanner(){if(bluetoothAdapter!=null)bleScanner=bluetoothAdapter.getBluetoothLeScanner();} private boolean savedAddress(String address){if(address==null||address.isEmpty())return false;JSONArray a=batArr();for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&address.equalsIgnoreCase(o.optString("address","")))return true;}return false;} private final ScanCallback scanCallback=new ScanCallback(){@Override public void onScanResult(int t,ScanResult r){try{BluetoothDevice d=r.getDevice();if(savedAddress(d.getAddress()))return;String name=r.getScanRecord()!=null?r.getScanRecord().getDeviceName():null;if((name==null||name.isEmpty())&&(Build.VERSION.SDK_INT<31||checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED))name=d.getName();JSONObject o=new JSONObject();o.put("name",name==null?"":name);o.put("address",d.getAddress());o.put("rssi",r.getRssi());eval("window.BoatStation&&BoatStation.onBleScanResult("+o+")");}catch(Exception ignored){}}}; private void startScan(){if(!hasBt()){requestBluetoothIfNeeded();return;}refreshScanner();if(bleScanner==null||bluetoothAdapter==null||!bluetoothAdapter.isEnabled())return;final int generation=++scanGeneration;try{if(scanning)bleScanner.stopScan(scanCallback);scanning=false;bleScanner.startScan(scanCallback);scanning=true;handler.postDelayed(()->{if(scanning&&generation==scanGeneration)stopScan();},10000);}catch(Exception ignored){scanning=false;}} private void stopScan(){scanGeneration++;if(!scanning||bleScanner==null||!hasBt()){scanning=false;return;}try{bleScanner.stopScan(scanCallback);}catch(Exception ignored){}scanning=false;} private void connectSavedBatteries(){if(!hasBt()||bluetoothAdapter==null||!bluetoothAdapter.isEnabled())return;JSONArray a=batArr();for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&!o.optString("address","").isEmpty())connectBattery(o.optInt("id"));}}
    private boolean currentGatt(int id,BluetoothGatt g){return g!=null&&batteryExists(id)&&batteryGatts.get(id)==g;} private void closeStaleGatt(BluetoothGatt g){if(g==null)return;try{g.disconnect();}catch(Exception ignored){}try{g.close();}catch(Exception ignored){}}
    private void connectBattery(int id){if(!hasBt()||bluetoothAdapter==null)return;try{batteryIo.execute(()->connectBatteryNow(id));}catch(Exception ignored){}}
    private void connectBatteryNow(int id){if(!hasBt()||bluetoothAdapter==null)return;JSONObject c=batteryConfig(id);if(c==null)return;String addr=c.optString("address","");if(addr.isEmpty())return;try{BluetoothGatt old=batteryGatts.remove(id);if(old!=null)closeStaleGatt(old);batteryVerified.remove(id);humDetected.remove(id);rxBuffers.remove(id);BluetoothDevice d=bluetoothAdapter.getRemoteDevice(addr);BluetoothGatt g=d.connectGatt(this,false,new BatteryGattCallback(id));batteryGatts.put(id,g);pushConnection(id,false);}catch(Exception ignored){}} private void pushConnection(int id,boolean connected){JSONObject c=batteryConfig(id);if(c==null)return;try{JSONObject o=new JSONObject(c.toString());o.put("connected",connected&&Boolean.TRUE.equals(batteryVerified.get(id)));o.put("detectedBms",Boolean.TRUE.equals(humDetected.get(id))?"Humsienk":"");Long t=batteryLastData.get(id);if(t!=null)o.put("lastDataTime",t);eval("window.BoatStation&&BoatStation.onBatteryConnection("+o+")");}catch(Exception ignored){}}
    private static byte[] frame(int cmd){int cs=cmd;return new byte[]{(byte)0xAA,(byte)cmd,0,(byte)(cs&255),(byte)((cs>>8)&255)};} private static int i32le(byte[] b,int o){return(b[o]&255)|((b[o+1]&255)<<8)|((b[o+2]&255)<<16)|(b[o+3]<<24);} private static long u32le(byte[] b,int o){return((long)b[o]&255)|(((long)b[o+1]&255)<<8)|(((long)b[o+2]&255)<<16)|(((long)b[o+3]&255)<<24);} private static int u16le(byte[] b,int o){return(b[o]&255)|((b[o+1]&255)<<8);} private boolean validFrame(byte[] f){if(f==null||f.length<5||(f[0]&255)!=0xAA)return false;int n=f[2]&255;if(f.length<5+n)return false;int expect=0;for(int i=1;i<3+n;i++)expect=(expect+(f[i]&255))&0xffff;int actual=(f[3+n]&255)|((f[4+n]&255)<<8);return expect==actual;}
    private void acceptChunk(int id,byte[] chunk){if(!batteryExists(id)||chunk==null||chunk.length==0)return;ByteArrayOutputStream out=rxBuffers.get(id);if(out==null){out=new ByteArrayOutputStream();rxBuffers.put(id,out);}try{if(out.size()==0&&chunk[0]!=(byte)0xAA)return;out.write(chunk);byte[] all=out.toByteArray();if(all.length<3)return;int total=(all[2]&255)+5;if(all.length<total)return;byte[] f=new byte[total];System.arraycopy(all,0,f,0,total);out.reset();if(all.length>total)out.write(all,total,all.length-total);if(validFrame(f))parseHumFrame(id,f);}catch(Exception e){out.reset();}}
    private void parseHumFrame(int id,byte[] f){if(!batteryExists(id))return;int cmd=f[1]&255,n=f[2]&255;if(cmd!=0x21||n<26)return;int p=3;try{double volts=i32le(f,p)/1000.0,amps=i32le(f,p+4)/1000.0;int soc=f[p+8]&255,soh=f[p+9]&255;double rem=u32le(f,p+10)/1000.0,total=u32le(f,p+14)/1000.0;int cycles=u16le(f,p+18);int t1=f[p+20];long now=System.currentTimeMillis();batteryVerified.put(id,true);batteryLastData.put(id,now);pushConnection(id,true);JSONObject o=new JSONObject();o.put("id",id);o.put("voltage",volts);o.put("current",amps);o.put("power",volts*amps);o.put("soc",soc);o.put("soh",soh);o.put("remainingAh",rem);o.put("totalAh",total);o.put("cycles",cycles);o.put("temperature",t1);o.put("time",now);o.put("lastDataTime",now);o.put("connected",true);o.put("bmsType","Humsienk");BatteryDiagnosticsLogger.recordData(MainActivity.this,batteryConfig(id),o,f);eval("window.BoatStation&&BoatStation.onBatteryData("+o+")");JSONObject cfg=batteryConfig(id);if(cfg!=null&&cfg.optInt("capacityAh",0)<=0&&total>0&&total<5000)updateBatteryInternal(id,-1,null,(int)Math.round(total),null,null);}catch(Exception ignored){}}
    private boolean subscribeHum(BluetoothGatt g,BluetoothGattCharacteristic c){if(!hasBt())return false;try{if(!g.setCharacteristicNotification(c,true))return false;BluetoothGattDescriptor d=c.getDescriptor(CCCD);if(d==null)return false;d.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);return g.writeDescriptor(d);}catch(Exception ignored){return false;}}
    private void sendHum(int id,int cmd){try{batteryIo.execute(()->sendHumNow(id,cmd));}catch(Exception ignored){}}
    private void sendHumNow(int id,int cmd){BluetoothGatt g=batteryGatts.get(id);if(g==null||!batteryExists(id)||!Boolean.TRUE.equals(humDetected.get(id))||!hasBt())return;try{BluetoothGattService s=g.getService(HUM_SERVICE);BluetoothGattCharacteristic w=s!=null?s.getCharacteristic(HUM_WRITE):null;if(w==null)return;w.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);w.setValue(frame(cmd));g.writeCharacteristic(w);}catch(Exception ignored){}}
    private void pollBatteryInternal(int id){sendHum(id,0x21);}
    private void pollAllBatteries(){try{batteryIo.execute(()->{for(Integer id:new ArrayList<>(batteryGatts.keySet()))if(batteryExists(id))sendHumNow(id,0x21);});}catch(Exception ignored){}}
    private class BatteryGattCallback extends BluetoothGattCallback{private final int id;private boolean connectedOnce=false;BatteryGattCallback(int id){this.id=id;} private boolean live(BluetoothGatt g){boolean ok=currentGatt(id,g);if(!ok)closeStaleGatt(g);return ok;} private void discover(BluetoothGatt g){if(!live(g))return;try{if(hasBt()&&!g.discoverServices())handler.postDelayed(()->{if(live(g))try{g.discoverServices();}catch(Exception ignored){}},300);}catch(Exception ignored){}} @Override public void onConnectionStateChange(BluetoothGatt g,int status,int ns){if(!live(g))return;boolean con=status==BluetoothGatt.GATT_SUCCESS&&ns==BluetoothProfile.STATE_CONNECTED;if(con){connectedOnce=true;BatteryDiagnosticsLogger.recordConnection(MainActivity.this,batteryConfig(id),true);batteryVerified.remove(id);pushConnection(id,false);boolean mtu=false;try{if(hasBt())mtu=g.requestMtu(247);}catch(Exception ignored){}if(!mtu)discover(g);}else{if(connectedOnce)BatteryDiagnosticsLogger.recordConnection(MainActivity.this,batteryConfig(id),false);connectedOnce=false;BluetoothGatt current=batteryGatts.get(id);if(current==g)batteryGatts.remove(id);batteryVerified.remove(id);humDetected.remove(id);rxBuffers.remove(id);pushConnection(id,false);closeStaleGatt(g);}} @Override public void onMtuChanged(BluetoothGatt g,int mtu,int status){if(live(g))discover(g);} @Override public void onServicesDiscovered(BluetoothGatt g,int status){if(!live(g)||status!=BluetoothGatt.GATT_SUCCESS)return;try{BluetoothGattService s=g.getService(HUM_SERVICE);BluetoothGattCharacteristic w=s!=null?s.getCharacteristic(HUM_WRITE):null,n=s!=null?s.getCharacteristic(HUM_NOTIFY):null;if(w!=null&&n!=null){humDetected.put(id,true);rxBuffers.put(id,new ByteArrayOutputStream());pushConnection(id,false);if(!subscribeHum(g,n)){handler.postDelayed(()->{if(live(g))subscribeHum(g,n);},250);}}}catch(Exception ignored){}} @Override public void onDescriptorWrite(BluetoothGatt g,BluetoothGattDescriptor d,int status){if(!live(g))return;if(CCCD.equals(d.getUuid())&&status==BluetoothGatt.GATT_SUCCESS){sendHum(id,0x00);handler.postDelayed(()->{if(live(g))pollBatteryInternal(id);},250);}} @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic c){if(live(g)&&HUM_NOTIFY.equals(c.getUuid()))acceptChunk(id,c.getValue());}}
    public class NativeBridge{@JavascriptInterface public boolean setGpsHistorySettings(boolean enabled,int retentionHours,int frequencySeconds){
            int hours=(retentionHours==0||retentionHours==1||retentionHours==3||retentionHours==6||retentionHours==12||retentionHours==24)?retentionHours:6;
            int frequency=(frequencySeconds==30||frequencySeconds==60||frequencySeconds==150||frequencySeconds==300||frequencySeconds==600)?frequencySeconds:60;
            boolean active=enabled&&hours>0;
            prefs().edit().putBoolean("gps_history_enabled",active).putInt("gps_history_hours",hours).putInt("gps_history_frequency",frequency).apply();
            runOnUiThread(()->applyGpsHistoryServiceSettings(active));
            return !active||checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;
        }
        @JavascriptInterface public boolean setGpsAnchorSettings(boolean enabled,double lat,double lon,double radiusMeters){
            boolean validPoint=Double.isFinite(lat)&&lat>=-90d&&lat<=90d&&Double.isFinite(lon)&&lon>=-180d&&lon<=180d;
            if(enabled&&!validPoint)return false;
            double safeRadius=Math.min(5000d,Math.max(5d,radiusMeters));
            SharedPreferences settings=prefs();
            SharedPreferences.Editor editor=settings.edit().putBoolean("gps_anchor_enabled",enabled&&validPoint).putString("gps_anchor_radius_meters",Double.toString(safeRadius)).putInt("gps_anchor_radius",Math.round((float)safeRadius));
            if(validPoint)editor.putString("gps_anchor_lat",Double.toString(lat)).putString("gps_anchor_lon",Double.toString(lon));
            else editor.remove("gps_anchor_lat").remove("gps_anchor_lon");
            editor.apply();
            runOnUiThread(()->applyGpsHistoryServiceSettings(enabled&&validPoint));
            return !enabled||!validPoint||(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED&&(Build.VERSION.SDK_INT<33||checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED));
        }
        @JavascriptInterface public boolean setGpsAnchorRadiusUnit(String unit){
            String safeUnit="ft".equals(unit)?"ft":"m";
            SharedPreferences settings=prefs();
            settings.edit().putString("gps_anchor_radius_unit",safeUnit).apply();
            runOnUiThread(()->applyGpsHistoryServiceSettings(settings.getBoolean("gps_history_enabled",false)));
            return true;
        }
        @JavascriptInterface public String getGpsHistory(int retentionHours){int hours=(retentionHours==0||retentionHours==1||retentionHours==3||retentionHours==6||retentionHours==12||retentionHours==24)?retentionHours:6;return GpsHistoryStore.get(MainActivity.this).recentJson(hours).toString();}
        @JavascriptInterface public String getGpsHistorySince(long afterTime,int retentionHours){int hours=(retentionHours==0||retentionHours==1||retentionHours==3||retentionHours==6||retentionHours==12||retentionHours==24)?retentionHours:6;return GpsHistoryStore.get(MainActivity.this).sinceJson(afterTime,hours).toString();}
        @JavascriptInterface public void clearGpsHistory(){GpsHistoryStore.get(MainActivity.this).clear();}@JavascriptInterface public void startBatteryScan(){runOnUiThread(MainActivity.this::startScan);}@JavascriptInterface public void stopBatteryScan(){runOnUiThread(MainActivity.this::stopScan);}@JavascriptInterface public String getSavedBanks(){return savedBanksJson().toString();}@JavascriptInterface public String getSavedBatteries(){return savedBatteriesJson().toString();}@JavascriptInterface public int addBank(String name){return addBankInternal(name);}@JavascriptInterface public void updateBank(int id,String name){runOnUiThread(()->updateBankInternal(id,name));}@JavascriptInterface public boolean deleteBank(int id){return deleteBankInternal(id);}@JavascriptInterface public int addBattery(int bankId,String name,int capacityAh,String bmsType){int id=addBatteryInternal(bankId,name,capacityAh,bmsType);runOnUiThread(MainActivity.this::refreshBatteryDiagnosticsService);return id;}@JavascriptInterface public void updateBattery(int id,int bankId,String name,int capacityAh,String bmsType){runOnUiThread(()->{updateBatteryInternal(id,bankId,name,Math.max(0,capacityAh),bmsType,null);pushConnection(id,Boolean.TRUE.equals(batteryVerified.get(id)));});}@JavascriptInterface public void setBatteryAddress(int id,String address){runOnUiThread(()->{updateBatteryInternal(id,-1,null,-1,null,address);connectBattery(id);refreshBatteryDiagnosticsService();});}@JavascriptInterface public void deleteBattery(int id){runOnUiThread(()->{deleteBatteryInternal(id);refreshBatteryDiagnosticsService();});}@JavascriptInterface public void pollBattery(int id){runOnUiThread(()->pollBatteryInternal(id));}@JavascriptInterface public void reconnectBatteries(){runOnUiThread(MainActivity.this::connectSavedBatteries);}@JavascriptInterface public boolean isBatteryDiagnosticsEnabled(){return BatteryDiagnosticsLogger.isEnabled(MainActivity.this);}@JavascriptInterface public String getBatteryDiagnosticsSummary(){return BatteryDiagnosticsStore.get(MainActivity.this).summaryJson(BatteryDiagnosticsLogger.isEnabled(MainActivity.this)).toString();}@JavascriptInterface public void setBatteryDiagnosticsEnabled(boolean enabled){runOnUiThread(()->{BatteryDiagnosticsLogger.setEnabled(MainActivity.this,enabled);refreshBatteryDiagnosticsService();if(enabled)connectSavedBatteries();});}}
    @Override protected void onResume(){super.onResume();if(accelSensor!=null)sensorManager.registerListener(this,accelSensor,SensorManager.SENSOR_DELAY_UI);if(magneticSensor!=null)sensorManager.registerListener(this,magneticSensor,SensorManager.SENSOR_DELAY_UI);refreshBatteryDiagnosticsService();handler.removeCallbacks(diagnosticsTicker);handler.removeCallbacks(statusTicker);handler.post(statusTicker);if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED){startLocationUpdates();startGpsHistoryServiceIfConfigured();}handler.postDelayed(this::connectSavedBatteries,800);} @Override protected void onPause(){super.onPause();sensorManager.unregisterListener(this);handler.removeCallbacks(statusTicker);handler.removeCallbacks(diagnosticsTicker);if(shouldMonitorBatteriesInBackground())handler.postDelayed(diagnosticsTicker,10000);stopScan();try{locationManager.removeUpdates(this);}catch(Exception ignored){}} @Override protected void onDestroy(){handler.removeCallbacks(statusTicker);handler.removeCallbacks(diagnosticsTicker);batteryIo.shutdownNow();super.onDestroy();for(BluetoothGatt g:batteryGatts.values())closeStaleGatt(g);batteryGatts.clear();batteryVerified.clear();batteryLastData.clear();humDetected.clear();rxBuffers.clear();}
    @Override public void onSensorChanged(SensorEvent e){if(e.sensor.getType()==Sensor.TYPE_ACCELEROMETER){System.arraycopy(e.values,0,gravity,0,3);hasGravity=true;double m=Math.sqrt(e.values[0]*e.values[0]+e.values[1]*e.values[1]+e.values[2]*e.values[2]);double motion=Math.abs(m-SensorManager.GRAVITY_EARTH);eval("window.BoatStation&&BoatStation.updateMotion("+String.format(java.util.Locale.US,"%.3f",motion)+")");}else if(e.sensor.getType()==Sensor.TYPE_MAGNETIC_FIELD){System.arraycopy(e.values,0,geomagnetic,0,3);hasGeomagnetic=true;}if(hasGravity&&hasGeomagnetic){float[]R=new float[9],I=new float[9];if(SensorManager.getRotationMatrix(R,I,gravity,geomagnetic)){float[]o=new float[3];SensorManager.getOrientation(R,o);double a=Math.toDegrees(o[0]);if(a<0)a+=360;eval("window.BoatStation&&BoatStation.updateCompass("+String.format(java.util.Locale.US,"%.1f",a)+")");}}} @Override public void onAccuracyChanged(Sensor s,int a){} @Override public void onProviderEnabled(String p){} @Override public void onProviderDisabled(String p){} @Override public void onStatusChanged(String p,int s,Bundle e){} private void eval(String js){if(webView!=null)webView.post(()->webView.evaluateJavascript(js,null));} @Override public void onBackPressed(){if(webView!=null&&webView.canGoBack())webView.goBack();else super.onBackPressed();}
}
