package com.chezteam.devicelink

/** Pure boundary decisions; exit rules must observe an inside fix before firing. */
object GeofenceCondition {
    data class Result(val valid: Boolean, val condition: Boolean, val rearm: Boolean, val armed: Boolean)
    fun evaluate(distance: Double, radius: Double, accuracy: Double, exit: Boolean, armed: Boolean): Result {
        val valid = accuracy.isFinite() && accuracy >= 0 && accuracy <= radius / 2
        if (!valid) return Result(false, false, false, armed)
        val margin = maxOf(10.0, accuracy)
        if (!exit) return Result(true, distance <= radius, distance > radius + margin, armed)
        val inside = distance + accuracy <= radius
        val nextArmed = armed || inside
        return Result(true, nextArmed && distance > radius + margin, inside, nextArmed)
    }
}
