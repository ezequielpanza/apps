package com.chezteam.devicelink

import java.text.Normalizer

object RouteNames {
    /** Null or blank clears the optional name. Reject controls before trimming. */
    fun normalize(input:String?):String? {
        if(input==null) return null
        require(input.length<=320 && input.codePoints().noneMatch {
            val type=Character.getType(it)
            type==Character.CONTROL.toInt() || type==Character.FORMAT.toInt() ||
                type==Character.SURROGATE.toInt() || type==Character.LINE_SEPARATOR.toInt() ||
                type==Character.PARAGRAPH_SEPARATOR.toInt()
        }) { "El nombre contiene caracteres no permitidos" }
        val name=Normalizer.normalize(input.trim(),Normalizer.Form.NFC)
        require(name.codePointCount(0,name.length)<=80) { "Usá hasta 80 caracteres" }
        return name.ifEmpty { null }
    }
}
