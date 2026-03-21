from django.urls import path
from . import views

urlpatterns = [
    path('', views.ScheduleView.as_view(), name='schedule'),
    path('settings/', views.SettingsView.as_view(), name='settings'),
    path('api/slots/', views.TimeSlotListView.as_view(), name='slot-list'),
    path('api/slots/create/', views.TimeSlotCreateView.as_view(), name='slot-create'),
    path('api/slots/<int:pk>/delete/', views.TimeSlotDeleteView.as_view(), name='slot-delete'),
]
