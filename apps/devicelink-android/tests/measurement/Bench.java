import com.chezteam.devicelink.DeviceHttp;
import java.net.*;
public class Bench {
 public static void main(String[] args) throws Exception {
  for(int i=0;i<30;i++){
   HttpURLConnection c=(HttpURLConnection)new URL("https://localhost:"+args[0]+DeviceHttp.BEAT_PATH).openConnection();
   try { if(!DeviceHttp.execute(c,"test-token",null).equals("{\"commands\":[]}")) throw new Exception("body"); }
   finally { c.disconnect(); }
   System.out.println(i); System.out.flush();
  }
 }
}
