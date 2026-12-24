package com.dadpay.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.foundation.isSystemInDarkTheme

private val OmniPocketLightScheme = lightColorScheme(
    primary = DadPayEmerald,
    onPrimary = DadPayWhite,
    secondary = DadPayOrange,
    onSecondary = DadPayWhite,
    tertiary = DadPayEmerald,
    onTertiary = DadPayWhite,
    background = DadPayOffWhite,
    onBackground = DadPayCharcoal,
    surface = DadPayWhite,
    onSurface = DadPayCharcoal,
    surfaceVariant = DadPaySurfaceTint,
    onSurfaceVariant = DadPayMuted,
    outline = DadPayBorder,
    error = DadPayWarning,
    onError = DadPayWhite
)

private val OmniPocketDarkScheme = darkColorScheme(
    primary = OmniPocketDarkAccent,
    onPrimary = OmniPocketDarkBackground,
    secondary = OmniPocketDarkDanger,
    onSecondary = OmniPocketDarkBackground,
    tertiary = OmniPocketDarkAccent,
    onTertiary = OmniPocketDarkBackground,
    background = OmniPocketDarkBackground,
    onBackground = OmniPocketDarkText,
    surface = OmniPocketDarkSurface,
    onSurface = OmniPocketDarkText,
    surfaceVariant = Color(0xFF282D2B),
    onSurfaceVariant = OmniPocketDarkMuted,
    outline = OmniPocketDarkBorder,
    error = OmniPocketDarkDanger,
    onError = OmniPocketDarkBackground
)

@Composable
fun DadPayTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    MaterialTheme(
        colorScheme = if (dark) OmniPocketDarkScheme else OmniPocketLightScheme,
        typography = DadPayTypography,
        content = content
    )
}
