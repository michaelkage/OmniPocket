package com.dadpay.telecom

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SimRoutingPolicyTest {
    @Test
    fun api30AndNewerCanAttemptMappingWhenPermissionAndSubscriptionExist() {
        assertTrue(
            SimRoutingPolicy.shouldAttemptExplicitMapping(
                sdkInt = 30,
                hasPhoneStatePermission = true,
                requestedSubscriptionId = 1
            )
        )
    }

    @Test
    fun api26To29UseAndroidDefaultSimFallback() {
        assertFalse(
            SimRoutingPolicy.shouldAttemptExplicitMapping(
                sdkInt = 29,
                hasPhoneStatePermission = true,
                requestedSubscriptionId = 1
            )
        )
    }

    @Test
    fun missingPermissionPreventsMappingAttempt() {
        assertFalse(
            SimRoutingPolicy.shouldAttemptExplicitMapping(
                sdkInt = 35,
                hasPhoneStatePermission = false,
                requestedSubscriptionId = 1
            )
        )
    }

    @Test
    fun missingSubscriptionPreventsMappingAttempt() {
        assertFalse(
            SimRoutingPolicy.shouldAttemptExplicitMapping(
                sdkInt = 35,
                hasPhoneStatePermission = true,
                requestedSubscriptionId = null
            )
        )
    }
}
