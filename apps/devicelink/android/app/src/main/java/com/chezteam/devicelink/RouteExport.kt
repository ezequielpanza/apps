package com.chezteam.devicelink

import android.util.JsonWriter
import java.io.Writer
import java.time.Instant

object RouteExport {
    private fun xml(s:String)=s.replace("&","&amp;").replace("<","&lt;").replace(">","&gt;")
        .replace("\"","&quot;").replace("'","&apos;")
    fun write(w:Writer,format:String,r:RouteTracker.Route,points:List<RouteTracker.Point>) {
        when(format) {
            "gpx" -> {
                w.write("<?xml version=\"1.0\" encoding=\"UTF-8\"?><gpx version=\"1.1\" creator=\"DeviceLink\" xmlns=\"http://www.topografix.com/GPX/1/1\" xmlns:dl=\"https://devicelink.app/schema/1\"><trk>")
                w.write("<name>${xml(r.name ?: r.id)}</name><trkseg>")
                points.forEach { p ->
                    w.write("<trkpt lat=\"${p.lat}\" lon=\"${p.lon}\"><time>${Instant.ofEpochMilli(p.measured)}</time><extensions><dl:id>${p.id}</dl:id><dl:sequence>${p.seq}</dl:sequence><dl:accuracyMeters>${p.accuracy}</dl:accuracyMeters>")
                    p.speed?.let { w.write("<dl:speedKmh>$it</dl:speedKmh>") }
                    w.write("</extensions></trkpt>")
                }
                w.write("</trkseg></trk></gpx>")
            }
            "geojson" -> {
                val j=JsonWriter(w)
                j.beginObject().name("type").value("FeatureCollection").name("routeId").value(r.id)
                    .name("routeName").value(r.name).name("features").beginArray()
                points.forEach { p ->
                    j.beginObject().name("type").value("Feature").name("geometry").beginObject()
                        .name("type").value("Point").name("coordinates").beginArray().value(p.lon).value(p.lat)
                        .endArray().endObject().name("properties").beginObject()
                        .name("id").value(p.id).name("routeId").value(r.id).name("routeName").value(r.name)
                        .name("sequence").value(p.seq).name("measuredAt").value(Instant.ofEpochMilli(p.measured).toString())
                        .name("accuracyMeters").value(p.accuracy).name("speedKmh")
                    if(p.speed==null) j.nullValue() else j.value(p.speed)
                    j.endObject().endObject()
                }
                j.endArray().endObject();j.flush()
            }
            "csv" -> {
                w.write("id,routeId,sequence,measuredAt,latitude,longitude,accuracyMeters,speedKmh,routeName\n")
                val name="\""+(r.name ?: "").replace("\"","\"\"")+"\""
                points.forEach { p -> w.write("${p.id},${p.route},${p.seq},${Instant.ofEpochMilli(p.measured)},${p.lat},${p.lon},${p.accuracy},${p.speed ?: ""},$name\n") }
            }
            else -> error("Formato inválido")
        }
    }
}
