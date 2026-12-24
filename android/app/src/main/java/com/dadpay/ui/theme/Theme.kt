package com.dadpay.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable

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

// Keep the current native screens on the shared light palette until the
// legacy DadPay banking screens have been migrated to dynamic colour roles.
@Composable
fun DadPayTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = OmniPocketLightScheme,
        typography = DadPayTypography,
        content = content
    )
}
