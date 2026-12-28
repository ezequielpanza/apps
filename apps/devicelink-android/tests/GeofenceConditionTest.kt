import com.chezteam.devicelink.GeofenceCondition

fun main() {
    fun exit(d: Double, a: Double = 5.0, armed: Boolean = false) = GeofenceCondition.evaluate(d, 100.0, a, true, armed)
    check(!exit(150.0).condition) // Starting outside is not an exit.
    val inside = exit(20.0)
    check(inside.armed && inside.rearm && !inside.condition)
    check(!exit(105.0, armed = inside.armed).condition) // Boundary noise.
    check(exit(111.0, armed = inside.armed).condition)
    check(!exit(160.0, a = 60.0, armed = true).valid)
    check(!exit(160.0, a = Double.NaN, armed = true).valid)
    check(exit(20.0, armed = true).rearm) // Repeat rules rearm on return.
    check(!exit(99.0, armed = true).rearm) // Uncertain return stays latched.
    check(GeofenceCondition.evaluate(90.0, 100.0, 5.0, false, false).condition)
    check(GeofenceCondition.evaluate(111.0, 100.0, 5.0, false, false).rearm)
    println("PASS: exit crossing, initial outside, accuracy margin, invalid GPS, reentry, legacy entry")
}
