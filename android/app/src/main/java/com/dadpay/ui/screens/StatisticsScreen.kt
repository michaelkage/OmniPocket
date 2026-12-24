package com.dadpay.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dadpay.data.MonthlyCashflowPreview
import com.dadpay.data.OmniPocketBackupPreview
import com.dadpay.ui.theme.*
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max

@Composable
fun StatisticsScreen(preview: OmniPocketBackupPreview?) {
    if (preview == null) {
        Column(Modifier.fillMaxSize().padding(22.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Your numbers, not guesses.", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
            Text("Import an OmniPocket backup to build reports from recorded ledger activity and dated snapshots.", color = DadPayMuted)
        }
        return
    }
    val thisMonth = preview.monthlyCashflow.firstOrNull { it.month == YearMonth.now().toString() }
    val monthIncome = thisMonth?.income ?: 0.0
    val monthExpense = thisMonth?.expense ?: 0.0
    val mark = currencyMark(preview.baseCurrency)
    val incomeLabel = thisMonth?.let { mark + money(it.income) } ?: "—"
    val expenseLabel = thisMonth?.let { mark + money(it.expense) } ?: "—"
    val netLabel = thisMonth?.let { (if (it.net >= 0) "+" else "−") + mark + money(kotlin.math.abs(it.net)) } ?: "—"
    LazyColumn(Modifier.fillMaxSize().background(DadPayOffWhite).padding(horizontal = 18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Column(Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text("Financial statistics", fontSize = 19.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
                Text(mark + "  ·  " + preview.baseCurrency + " BASE CURRENCY  ·  LEDGER-DERIVED", fontSize = 9.sp, letterSpacing = 1.sp, color = DadPayMuted, fontWeight = FontWeight.Bold)
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatCard("INCOME THIS MONTH", incomeLabel, DadPayEmerald, Modifier.weight(1f))
                StatCard("SPENDING THIS MONTH", expenseLabel, DadPayOrange, Modifier.weight(1f))
            }
        }
        item {
            StatCard("NET CASH FLOW", netLabel, if (monthIncome >= monthExpense) DadPayEmerald else DadPayOrange, Modifier.fillMaxWidth())
        }
        item { SectionTitle("Monthly cash flow", "RECORDED INCOME VS SPENDING") }
        if (preview.monthlyCashflow.isEmpty()) {
            item { EmptyReport("No dated income or spending entries are available for this report.") }
        } else {
            item { MonthlyCashflowChart(preview.monthlyCashflow.takeLast(12)) }
            item { MonthLegend() }
            items(preview.monthlyCashflow.takeLast(12).asReversed().size) { index ->
                val row = preview.monthlyCashflow.takeLast(12).asReversed()[index]
                MonthSummaryRow(row, mark)
            }
        }
        item { SectionTitle("Spending by category", "CURRENT MONTH · " + YearMonth.now()) }
        if (preview.currentMonthCategories.isEmpty()) {
            item { EmptyReport("No effective expense transactions are recorded for this month.") }
        } else {
            val maxAmount = preview.currentMonthCategories.maxOf { it.amount }.coerceAtLeast(1.0)
            items(preview.currentMonthCategories.size) { index ->
                val category = preview.currentMonthCategories[index]
                CategorySummaryRow(category.category, category.amount, maxAmount, mark)
            }
        }
        item { SectionTitle("Net worth history", "SAVED DAILY SNAPSHOTS") }
        when {
            preview.historicalNetWorth.isEmpty() -> item {
                EmptyReport("This backup has no dated net-worth snapshots in " + preview.baseCurrency + ". The chart will appear when the backup contains real daily snapshots.")
            }
            preview.historicalNetWorth.size == 1 -> item {
                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    StatCard("RECORDED SNAPSHOT · " + preview.historicalNetWorth.single().date, mark + money(preview.historicalNetWorth.single().value), DadPayEmerald, Modifier.fillMaxWidth())
                    Text("One snapshot is a point, not a trend. A second dated snapshot is needed before drawing a history line.", fontSize = 11.sp, color = DadPayMuted)
                }
            }
            else -> item {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    NetWorthHistoryChart(preview.historicalNetWorth.map { it.date to it.value })
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(preview.historicalNetWorth.first().date, color = DadPayMuted, fontSize = 9.sp)
                        Text(preview.historicalNetWorth.last().date, color = DadPayMuted, fontSize = 9.sp)
                    }
                    Text("Recorded snapshot values · " + preview.historicalNetWorth.size + " dates", fontSize = 10.sp, color = DadPayMuted)
                }
            }
        }
        item { Spacer(Modifier.height(18.dp)) }
    }
}

@Composable private fun StatCard(label: String, value: String, accent: Color, modifier: Modifier = Modifier) {
    Card(modifier, shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(label, fontSize = 9.sp, letterSpacing = 1.sp, fontWeight = FontWeight.Bold, color = DadPayMuted)
            Text(value, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = accent, maxLines = 1)
        }
    }
}
@Composable private fun SectionTitle(title: String, eyebrow: String) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        Text(eyebrow, fontSize = 9.sp, letterSpacing = 1.sp, color = DadPayMuted, fontWeight = FontWeight.Bold)
    }
}
@Composable private fun EmptyReport(message: String) {
    Card(shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Text(message, Modifier.fillMaxWidth().padding(15.dp), fontSize = 12.sp, color = DadPayMuted)
    }
}
@Composable private fun MonthLegend() {
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        LegendItem("Income", DadPayEmerald); LegendItem("Spending", DadPayOrange)
    }
}
@Composable private fun LegendItem(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Box(Modifier.size(7.dp).background(color, RoundedCornerShape(50)))
        Text(label, fontSize = 10.sp, color = DadPayMuted)
    }
}
@Composable private fun MonthlyCashflowChart(rows: List<MonthlyCashflowPreview>) {
    val maxValue = rows.maxOfOrNull { max(it.income, it.expense) }?.coerceAtLeast(1.0) ?: 1.0
    Column(Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(4.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Canvas(Modifier.fillMaxWidth().height(132.dp)) {
            val groupWidth = size.width / rows.size.coerceAtLeast(1)
            val barWidth = (groupWidth * 0.27f).coerceAtLeast(3f)
            rows.forEachIndexed { index, row ->
                val center = groupWidth * (index + 0.5f)
                val incomeHeight = (row.income / maxValue).toFloat() * size.height * 0.88f
                val expenseHeight = (row.expense / maxValue).toFloat() * size.height * 0.88f
                drawRect(DadPayEmerald, Offset(center - barWidth - 1f, size.height - incomeHeight), Size(barWidth, incomeHeight))
                drawRect(DadPayOrange, Offset(center + 1f, size.height - expenseHeight), Size(barWidth, expenseHeight))
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            rows.forEach { row ->
                Text(runCatching { YearMonth.parse(row.month).format(DateTimeFormatter.ofPattern("MMM", Locale.getDefault())) }.getOrDefault(row.month.takeLast(2)), fontSize = 8.sp, color = DadPayMuted)
            }
        }
    }
}
@Composable private fun MonthSummaryRow(row: MonthlyCashflowPreview, mark: String) {
    Row(Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(4.dp)).padding(11.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(row.month, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = DadPayCharcoal, modifier = Modifier.weight(1f))
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("In " + mark + money(row.income), color = DadPayEmerald, fontSize = 10.sp)
            Text("Out " + mark + money(row.expense), color = DadPayOrange, fontSize = 10.sp)
        }
    }
}
@Composable private fun CategorySummaryRow(category: String, amount: Double, maxAmount: Double, mark: String) {
    Column(Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(4.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(category, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = DadPayCharcoal, modifier = Modifier.weight(1f))
            Text(mark + money(amount), fontSize = 11.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        }
        Box(Modifier.fillMaxWidth().height(6.dp).background(Color(0xFFE8EEE8), RoundedCornerShape(50))) {
            Box(Modifier.fillMaxWidth((amount / maxAmount).toFloat().coerceIn(0f,1f)).height(6.dp).background(DadPayOrange, RoundedCornerShape(50)))
        }
    }
}
@Composable private fun NetWorthHistoryChart(rows: List<Pair<String, Double>>) {
    val minValue = rows.minOf { it.second }
    val maxValue = rows.maxOf { it.second }
    val range = (maxValue - minValue).takeIf { it > 0.0 } ?: 1.0
    Canvas(Modifier.fillMaxWidth().height(150.dp).background(Color.White, RoundedCornerShape(4.dp)).padding(12.dp)) {
        val path = Path()
        val points = rows.mapIndexed { index, row ->
            val x = if (rows.size == 1) size.width / 2f else index.toFloat() / (rows.size - 1) * size.width
            val y = size.height - (((row.second - minValue) / range).toFloat() * size.height * 0.86f) - size.height * 0.07f
            Offset(x, y)
        }
        points.forEachIndexed { index, point -> if (index == 0) path.moveTo(point.x, point.y) else path.lineTo(point.x, point.y) }
        drawPath(path, DadPayEmerald, style = Stroke(width = 2.5.dp.toPx()))
        points.forEach { drawCircle(DadPayEmerald, radius = 3.dp.toPx(), center = it) }
    }
}
private fun currencyMark(code: String): String = when (code.uppercase()) {
    "NGN" -> "₦"; "USD" -> "\$"; "GBP" -> "£"; "EUR" -> "€"; "GHS" -> "₵"; "KES" -> "KSh "; "ZAR" -> "R"
    else -> code.uppercase() + " "
}
private fun money(value: Double) = String.format(Locale.US, "%,.2f", value)
